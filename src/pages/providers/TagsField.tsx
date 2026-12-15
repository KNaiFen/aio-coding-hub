import { X } from "lucide-react";
import { FormField } from "../../ui/FormField";
import { tagBadgeClassName, tagRemoveButtonClassName } from "./providerEditorUtils";

export function TagsField(props: {
  tags: string[];
  setTags: React.Dispatch<React.SetStateAction<string[]>>;
  tagInput: string;
  setTagInput: (value: string) => void;
  saving: boolean;
}) {
  const { tags, setTags, tagInput, setTagInput, saving } = props;

  return (
    <FormField label="标签" hint="按 Enter 添加标签">
      {(fieldId) => (
        <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-line bg-surface-inset px-2.5 py-1 transition-colors focus-within:border-ring focus-within:bg-surface-panel focus-within:ring-2 focus-within:ring-ring/20">
          {tags.map((tag) => (
            <span key={tag} className={tagBadgeClassName(tag)}>
              {tag}
              <button
                type="button"
                onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                className={tagRemoveButtonClassName(tag)}
                disabled={saving}
                aria-label={`移除标签 ${tag}`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
          <input
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            id={fieldId}
            aria-label="标签"
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const trimmed = tagInput.trim();
              if (!trimmed) return;
              if (tags.includes(trimmed)) {
                setTagInput("");
                return;
              }
              setTags((prev) => [...prev, trimmed]);
              setTagInput("");
            }}
            placeholder={tags.length === 0 ? "输入标签后按 Enter" : ""}
            className="min-w-[80px] flex-1 border-none bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            disabled={saving}
          />
        </div>
      )}
    </FormField>
  );
}
