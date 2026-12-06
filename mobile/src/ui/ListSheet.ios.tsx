import { BottomSheet, Group, Host } from "@expo/ui/swift-ui";
import { frame, presentationBackground, presentationDetents, presentationDragIndicator } from "@expo/ui/swift-ui/modifiers";
import type { ListSheetProps } from "./ListSheet";

export type { ListSheetProps } from "./ListSheet";

export function ListSheet({ onDismiss, containerColor, isPresented = true, children }: ListSheetProps) {
  return <Host style={{ position: "absolute" }} pointerEvents="none">
    <BottomSheet isPresented={isPresented} onIsPresentedChange={() => {}} onDismiss={onDismiss} fitToContents={false}>
      <Group modifiers={[frame({ maxWidth: Infinity, alignment: "topLeading" }), presentationDragIndicator("visible"), presentationDetents(["large"]), presentationBackground(containerColor)]}>{children}</Group>
    </BottomSheet>
  </Host>;
}
