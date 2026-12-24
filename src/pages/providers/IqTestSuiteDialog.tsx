import { useState } from "react";
import {
  Dialog as DialogRoot,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/shadcn/dialog";
import { Button } from "../../ui/Button";
import { IqTestSuiteContent } from "./IqTestSuiteContent";

export type IqTestSuiteDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function IqTestSuiteDialog({ open, onOpenChange }: IqTestSuiteDialogProps) {
  const [isBusy, setIsBusy] = useState(false);

  return (
    <DialogRoot
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isBusy) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="max-w-5xl max-h-[calc(100vh-2rem)] md:h-[min(780px,calc(100vh-3rem))]"
        aria-describedby={undefined}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-5 py-3.5">
          <DialogTitle>智商题库与默认裁判</DialogTitle>
          <DialogDescription className="sr-only">
            管理全局默认裁判供应商、数据保留策略以及智商测试题库
          </DialogDescription>
          <DialogClose asChild>
            <Button variant="secondary" size="sm" className="shrink-0 whitespace-nowrap text-xs">
              关闭
            </Button>
          </DialogClose>
        </div>

        <IqTestSuiteContent active={open} onBusyChange={setIsBusy} />
      </DialogContent>
    </DialogRoot>
  );
}
