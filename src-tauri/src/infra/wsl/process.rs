//! Bounded readers that keep draining child process pipes after truncation.

use std::io::{self, Read};
use std::thread::{self, JoinHandle};

const OUTPUT_READ_CHUNK_SIZE: usize = 8 * 1024;

#[derive(Debug)]
pub(super) struct LimitedOutput {
    pub(super) bytes: Vec<u8>,
    pub(super) truncated: bool,
    pub(super) limit: usize,
}

impl LimitedOutput {
    fn empty(limit: usize) -> Self {
        Self {
            bytes: Vec::new(),
            truncated: false,
            limit,
        }
    }
}

pub(super) fn read_limited_output<R: Read>(
    mut reader: R,
    limit: usize,
) -> io::Result<LimitedOutput> {
    let mut output = LimitedOutput::empty(limit);
    output.bytes.reserve(limit.min(OUTPUT_READ_CHUNK_SIZE));
    let mut chunk = [0; OUTPUT_READ_CHUNK_SIZE];

    loop {
        let read = reader.read(&mut chunk)?;
        if read == 0 {
            return Ok(output);
        }

        let keep = read.min(limit - output.bytes.len());
        output.bytes.extend_from_slice(&chunk[..keep]);
        output.truncated |= keep < read;
    }
}

#[derive(Debug)]
pub(super) enum OutputReadError {
    Read(io::Error),
    Panicked,
}

type OutputReader = JoinHandle<io::Result<LimitedOutput>>;
type OutputReadResult = Result<LimitedOutput, OutputReadError>;

pub(super) fn spawn_limited_output_reader<R: Read + Send + 'static>(
    reader: R,
    limit: usize,
) -> OutputReader {
    thread::spawn(move || read_limited_output(reader, limit))
}

fn join_limited_output_reader(task: Option<OutputReader>, limit: usize) -> OutputReadResult {
    match task {
        Some(task) => task
            .join()
            .map_err(|_| OutputReadError::Panicked)?
            .map_err(OutputReadError::Read),
        None => Ok(LimitedOutput::empty(limit)),
    }
}

pub(super) fn drain_output_readers(
    stdout_task: Option<OutputReader>,
    stderr_task: Option<OutputReader>,
    stdout_limit: usize,
    stderr_limit: usize,
) -> (OutputReadResult, OutputReadResult) {
    (
        join_limited_output_reader(stdout_task, stdout_limit),
        join_limited_output_reader(stderr_task, stderr_limit),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_output_shorter_than_limit() {
        let output = read_limited_output(&b"small"[..], 8).expect("read output");

        assert_eq!(output.bytes, b"small");
        assert!(!output.truncated);
        assert_eq!(output.limit, 8);
    }

    #[test]
    fn keeps_output_at_limit_without_marking_truncation() {
        let output = read_limited_output(&b"12345678"[..], 8).expect("read output");

        assert_eq!(output.bytes, b"12345678");
        assert!(!output.truncated);
        assert_eq!(output.limit, 8);
    }

    #[test]
    fn drains_to_eof_after_reaching_limit() {
        let input = vec![b'x'; OUTPUT_READ_CHUNK_SIZE * 2 + 1];
        let mut reader = input.as_slice();
        let output = read_limited_output(&mut reader, 8).expect("read output");

        assert_eq!(output.bytes, b"xxxxxxxx");
        assert!(output.truncated);
        assert_eq!(output.limit, 8);
        assert!(reader.is_empty());
    }
}
