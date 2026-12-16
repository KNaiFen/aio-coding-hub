import { createContext, useContext } from "react";

export type TitleBarSlotContextValue = {
  /** True whenever mounted inside AppLayout so PageHeader portals into TitleBar instead of flashing inline. */
  managed: boolean;
  slotElement: HTMLDivElement | null;
};

export const TitleBarSlotContext = createContext<TitleBarSlotContextValue>({
  managed: false,
  slotElement: null,
});

export function useTitleBarSlot(): TitleBarSlotContextValue {
  return useContext(TitleBarSlotContext);
}
