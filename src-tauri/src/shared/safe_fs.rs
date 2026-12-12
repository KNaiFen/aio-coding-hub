//! Handle-based filesystem primitives for callers that manage trusted directories.

#[cfg(unix)]
use rustix::fs::{Mode, OFlags};
#[cfg(unix)]
use std::ffi::OsStr;
use std::fs::File;
use std::io;
#[cfg(windows)]
use std::os::windows::io::{AsRawHandle as _, FromRawHandle as _};
#[cfg(unix)]
use std::path::Path;
#[cfg(windows)]
use windows_sys::Win32::Foundation::HANDLE;
#[cfg(windows)]
use windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct FileIdentity {
    pub(crate) volume: u64,
    pub(crate) file: u64,
}

#[cfg(unix)]
impl From<&rustix::fs::Stat> for FileIdentity {
    fn from(stat: &rustix::fs::Stat) -> Self {
        // Unix targets use different widths and signedness for dev_t and ino_t.
        Self {
            volume: i128::from(stat.st_dev) as u64,
            file: i128::from(stat.st_ino) as u64,
        }
    }
}

#[cfg(unix)]
pub(crate) fn file_identity_from_handle(file: &File) -> io::Result<FileIdentity> {
    Ok(FileIdentity::from(&rustix::fs::fstat(file)?))
}

#[cfg(unix)]
const OPEN_DIR_NO_FOLLOW_FLAGS: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);

#[cfg(unix)]
pub(crate) fn open_dir_no_follow(path: &Path) -> io::Result<File> {
    Ok(rustix::fs::open(path, OPEN_DIR_NO_FOLLOW_FLAGS, Mode::empty())?.into())
}

#[cfg(unix)]
pub(crate) fn open_dir_at_no_follow(dir: &File, name: &OsStr) -> io::Result<File> {
    Ok(rustix::fs::openat(dir, name, OPEN_DIR_NO_FOLLOW_FLAGS, Mode::empty())?.into())
}

#[cfg(unix)]
pub(crate) fn rename_at_no_replace(
    old_dir: &File,
    old_name: &OsStr,
    new_dir: &File,
    new_name: &OsStr,
) -> io::Result<()> {
    rustix::fs::renameat_with(
        old_dir,
        old_name,
        new_dir,
        new_name,
        rustix::fs::RenameFlags::NOREPLACE,
    )
    .map_err(Into::into)
}

#[cfg(windows)]
impl From<&BY_HANDLE_FILE_INFORMATION> for FileIdentity {
    fn from(info: &BY_HANDLE_FILE_INFORMATION) -> Self {
        Self {
            volume: u64::from(info.dwVolumeSerialNumber),
            file: (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
        }
    }
}

#[cfg(windows)]
pub(crate) fn windows_file_information(file: &File) -> io::Result<BY_HANDLE_FILE_INFORMATION> {
    use windows_sys::Win32::Storage::FileSystem::GetFileInformationByHandle;

    let mut info = std::mem::MaybeUninit::zeroed();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { info.assume_init() })
}

#[cfg(windows)]
pub(crate) fn windows_handle_info(file: &File) -> io::Result<(FileIdentity, u32)> {
    let info = windows_file_information(file)?;
    Ok((FileIdentity::from(&info), info.dwFileAttributes))
}

#[cfg(windows)]
pub(crate) struct WindowsDirectoryEntry {
    // Windows filenames can contain unpaired surrogates. Keep the exact name for relative opens.
    pub(crate) name: Vec<u16>,
    pub(crate) file_id: u64,
    pub(crate) attributes: u32,
}

#[cfg(windows)]
pub(crate) enum WindowsDirRecordError {
    HeaderOverflow,
    Alignment,
    NameLength,
    LengthOverflow,
    BoundsOverflow,
    Bounds,
}

#[cfg(windows)]
pub(crate) enum WindowsDirEnumError<E> {
    Os(u32),
    Record(WindowsDirRecordError),
    Callback(E),
}

#[cfg(windows)]
pub(crate) fn read_windows_directory_entries<E>(
    dir: &File,
    mut restart_scan: bool,
    mut on_entry: impl FnMut(WindowsDirectoryEntry) -> Result<(), E>,
) -> Result<(), WindowsDirEnumError<E>> {
    use self::WindowsDirEnumError::{Callback, Os, Record};
    use self::WindowsDirRecordError::{
        Alignment, Bounds, BoundsOverflow, HeaderOverflow, LengthOverflow, NameLength,
    };
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_NO_MORE_FILES};
    use windows_sys::Win32::Storage::FileSystem::{
        FileIdBothDirectoryInfo, FileIdBothDirectoryRestartInfo, GetFileInformationByHandleEx,
        FILE_ID_BOTH_DIR_INFO,
    };

    loop {
        let mut buffer = vec![0_u64; (64 * 1024) / std::mem::size_of::<u64>()];
        let buffer_bytes = buffer.len() * std::mem::size_of::<u64>();
        let info_class = if restart_scan {
            FileIdBothDirectoryRestartInfo
        } else {
            FileIdBothDirectoryInfo
        };
        let ok = unsafe {
            GetFileInformationByHandleEx(
                dir.as_raw_handle(),
                info_class,
                buffer.as_mut_ptr().cast(),
                buffer_bytes as u32,
            )
        };
        if ok == 0 {
            let error = unsafe { GetLastError() };
            if error == ERROR_NO_MORE_FILES {
                return Ok(());
            }
            return Err(Os(error));
        }
        restart_scan = false;

        let header = std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, FileName);
        let alignment = std::mem::align_of::<FILE_ID_BOTH_DIR_INFO>();
        let mut offset = 0usize;
        loop {
            let fixed_end = offset
                .checked_add(std::mem::size_of::<FILE_ID_BOTH_DIR_INFO>())
                .ok_or(Record(HeaderOverflow))?;
            if !offset.is_multiple_of(alignment) || fixed_end > buffer_bytes {
                return Err(Record(Alignment));
            }
            let record = unsafe { buffer.as_ptr().cast::<u8>().add(offset) };
            let info = unsafe { &*record.cast::<FILE_ID_BOTH_DIR_INFO>() };
            let name_bytes = info.FileNameLength as usize;
            if !name_bytes.is_multiple_of(std::mem::size_of::<u16>()) {
                return Err(Record(NameLength));
            }
            let minimum_record = header
                .checked_add(name_bytes)
                .ok_or(Record(LengthOverflow))?;
            let record_len = if info.NextEntryOffset == 0 {
                minimum_record
            } else {
                info.NextEntryOffset as usize
            };
            let record_end = offset
                .checked_add(record_len)
                .ok_or(Record(BoundsOverflow))?;
            if record_len < minimum_record
                || info.NextEntryOffset != 0 && !record_len.is_multiple_of(alignment)
                || record_end > buffer_bytes
            {
                return Err(Record(Bounds));
            }
            let name_len = name_bytes / std::mem::size_of::<u16>();
            let name = unsafe {
                let name_ptr = record.add(header).cast::<u16>();
                std::slice::from_raw_parts(name_ptr, name_len)
            };
            if name != [u16::from(b'.')] && name != [u16::from(b'.'), u16::from(b'.')] {
                on_entry(WindowsDirectoryEntry {
                    name: name.to_vec(),
                    file_id: info.FileId as u64,
                    attributes: info.FileAttributes,
                })
                .map_err(Callback)?;
            }
            if info.NextEntryOffset == 0 {
                break;
            }
            offset = record_end;
        }
    }
}

#[cfg(windows)]
pub(crate) enum WindowsChildOpenError {
    NameTooLong,
    NtStatus(i32),
}

#[cfg(windows)]
pub(crate) fn open_windows_child_no_follow(
    parent: &File,
    name: &mut [u16],
    desired_access: u32,
    share_mode: u32,
    create_options: u32,
) -> Result<File, WindowsChildOpenError> {
    use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
    use windows_sys::Wdk::Storage::FileSystem::{
        NtCreateFile, FILE_OPEN, FILE_OPEN_REPARSE_POINT, FILE_SYNCHRONOUS_IO_NONALERT,
    };
    use windows_sys::Win32::Foundation::UNICODE_STRING;
    use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

    let byte_len = u16::try_from(std::mem::size_of_val(name))
        .map_err(|_| WindowsChildOpenError::NameTooLong)?;
    let unicode = UNICODE_STRING {
        Length: byte_len,
        MaximumLength: byte_len,
        Buffer: name.as_mut_ptr(),
    };
    let attributes = OBJECT_ATTRIBUTES {
        Length: std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: parent.as_raw_handle(),
        ObjectName: &unicode,
        Attributes: 0,
        SecurityDescriptor: std::ptr::null(),
        SecurityQualityOfService: std::ptr::null(),
    };
    let mut io_status = std::mem::MaybeUninit::<IO_STATUS_BLOCK>::zeroed();
    let mut handle: HANDLE = std::ptr::null_mut();
    let status = unsafe {
        NtCreateFile(
            &mut handle,
            desired_access,
            &attributes,
            io_status.as_mut_ptr(),
            std::ptr::null(),
            0,
            share_mode,
            FILE_OPEN,
            FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT | create_options,
            std::ptr::null(),
            0,
        )
    };
    if status < 0 || handle.is_null() {
        return Err(WindowsChildOpenError::NtStatus(status));
    }
    Ok(unsafe { File::from_raw_handle(handle) })
}

#[cfg(windows)]
pub(crate) fn rename_windows_handle_no_replace(
    file: &File,
    root_directory: HANDLE,
    target_utf16: &[u16],
) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{
        FileRenameInfo, SetFileInformationByHandle, FILE_RENAME_INFO,
    };

    let name_bytes = std::mem::size_of_val(target_utf16);
    let header = std::mem::offset_of!(FILE_RENAME_INFO, FileName);
    let byte_len = header
        .checked_add(name_bytes)
        .and_then(|len| u32::try_from(len).ok())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "rename target is too long"))?;
    let mut buffer = vec![0_u64; (byte_len as usize).div_ceil(std::mem::size_of::<u64>())];
    let data = buffer.as_mut_ptr().cast::<u8>();
    let info = data.cast::<FILE_RENAME_INFO>();
    let ok = unsafe {
        (*info).Anonymous.ReplaceIfExists = 0;
        (*info).RootDirectory = root_directory;
        (*info).FileNameLength = name_bytes as u32;
        std::ptr::copy_nonoverlapping(
            target_utf16.as_ptr(),
            data.add(header).cast::<u16>(),
            target_utf16.len(),
        );
        SetFileInformationByHandle(file.as_raw_handle(), FileRenameInfo, data.cast(), byte_len)
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) fn delete_windows_handle_posix(file: &File) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfoEx, SetFileInformationByHandle, FILE_DISPOSITION_FLAG_DELETE,
        FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE, FILE_DISPOSITION_FLAG_POSIX_SEMANTICS,
        FILE_DISPOSITION_INFO_EX,
    };

    let disposition = FILE_DISPOSITION_INFO_EX {
        Flags: FILE_DISPOSITION_FLAG_DELETE
            | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS
            | FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE,
    };
    let ok = unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfoEx,
            (&disposition as *const FILE_DISPOSITION_INFO_EX).cast(),
            std::mem::size_of::<FILE_DISPOSITION_INFO_EX>() as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_identity_matches_reopened_file_and_distinguishes_other_files() {
        let dir = tempfile::tempdir().expect("tempdir");
        let first = dir.path().join("first");
        let second = dir.path().join("second");
        std::fs::write(&first, b"").expect("create first file");
        std::fs::write(&second, b"").expect("create second file");

        #[cfg(windows)]
        let file_identity_from_handle = |file: &File| windows_handle_info(file).map(|(id, _)| id);

        let handle = File::open(&first).expect("open first file");
        let reopened = File::open(&first).expect("reopen first file");
        let other = File::open(&second).expect("open second file");
        let identity = file_identity_from_handle(&handle).expect("first file identity");
        assert_eq!(
            identity,
            file_identity_from_handle(&reopened).expect("reopened file identity")
        );
        assert_ne!(
            identity,
            file_identity_from_handle(&other).expect("second file identity")
        );
    }

    #[cfg(unix)]
    #[test]
    fn directory_opens_reject_symlinks() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("target");
        let link = dir.path().join("link");
        std::fs::create_dir(&target).expect("create target directory");
        std::os::unix::fs::symlink(&target, &link).expect("create directory symlink");

        assert!(open_dir_no_follow(&link).is_err());
        let parent = open_dir_no_follow(dir.path()).expect("open parent directory");
        assert!(open_dir_at_no_follow(&parent, OsStr::new("link")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rename_at_no_replace_preserves_both_files_when_target_exists() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("source");
        let target = dir.path().join("target");
        std::fs::write(&source, b"source").expect("write source");
        std::fs::write(&target, b"target").expect("write target");

        let parent = open_dir_no_follow(dir.path()).expect("open parent directory");
        let error = rename_at_no_replace(&parent, "source".as_ref(), &parent, "target".as_ref())
            .expect_err("existing destination must not be replaced");
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&source).expect("source contents"), b"source");
        assert_eq!(std::fs::read(&target).expect("target contents"), b"target");
    }
}
