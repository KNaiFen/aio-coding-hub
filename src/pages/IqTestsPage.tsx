import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useIqTestEventsInvalidation } from "../query/iqTest";
import { PageHeader } from "../ui/PageHeader";
import { TabList, type TabListItem } from "../ui/TabList";
import { IqTestSuiteContent } from "./providers/IqTestSuiteContent";
import { GlobalFingerprintBankTab } from "./iq-tests/GlobalFingerprintBankTab";
import { GlobalIqGalleryTab } from "./iq-tests/GlobalIqGalleryTab";
import { GlobalIqHistoryTab } from "./iq-tests/GlobalIqHistoryTab";

export type IqTestsTabKey = "history" | "gallery" | "suite" | "fingerprint_bank";

const IQ_TESTS_TABS: Array<TabListItem<IqTestsTabKey>> = [
  { key: "history", label: "历史记录" },
  { key: "gallery", label: "画图画廊" },
  { key: "suite", label: "题库与裁判" },
  { key: "fingerprint_bank", label: "指纹参考库" },
];

function parseIqTestsTab(raw: string | null): IqTestsTabKey {
  switch (raw) {
    case "gallery":
      return "gallery";
    case "suite":
      return "suite";
    case "fingerprint_bank":
      return "fingerprint_bank";
    default:
      return "history";
  }
}

export function IqTestsPage() {
  useIqTestEventsInvalidation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseIqTestsTab(searchParams.get("tab"));
  const [galleryFocusRunId, setGalleryFocusRunId] = useState<number | null>(null);

  const setTab = useCallback(
    (next: IqTestsTabKey) => {
      if (next !== "gallery") {
        setGalleryFocusRunId(null);
      }
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          params.set("tab", next);
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const handleJumpToGallery = useCallback(
    (runId: number) => {
      setGalleryFocusRunId(runId);
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          params.set("tab", "gallery");
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const handleConsumeFocusRunId = useCallback(() => {
    setGalleryFocusRunId(null);
  }, []);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        title="智商测试"
        actions={
          <div className="flex h-full min-w-0 max-w-full items-center overflow-x-auto scrollbar-none">
            <TabList<IqTestsTabKey>
              ariaLabel="智商测试中心视图切换"
              items={IQ_TESTS_TABS}
              value={tab}
              onChange={setTab}
              variant="underline"
              className="h-full w-max border-b-0"
              buttonClassName="h-full shrink-0 whitespace-nowrap py-0 after:bottom-0"
            />
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {tab === "history" ? (
          <GlobalIqHistoryTab onJumpToGallery={handleJumpToGallery} />
        ) : tab === "gallery" ? (
          <GlobalIqGalleryTab
            focusRunId={galleryFocusRunId}
            onConsumeFocusRunId={handleConsumeFocusRunId}
          />
        ) : tab === "suite" ? (
          <IqTestSuiteContent active={true} />
        ) : (
          <GlobalFingerprintBankTab />
        )}
      </div>
    </div>
  );
}
