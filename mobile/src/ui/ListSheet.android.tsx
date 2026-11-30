import { Column, Host, ModalBottomSheet, type ModalBottomSheetRef } from "@expo/ui/jetpack-compose";
import { fillMaxHeight } from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import type { ListSheetProps } from "./ListSheet";

export type { ListSheetProps } from "./ListSheet";

export function ListSheet({ onDismiss, containerColor, isPresented = true, dismissible = true, children }: ListSheetProps) {
  const sheet = useRef<ModalBottomSheetRef>(null);
  const [mounted, setMounted] = useState(isPresented);
  useEffect(() => {
    if (isPresented) {
      setMounted(true);
      return;
    }
    let cancelled = false;
    void sheet.current?.hide().then(() => { if (!cancelled) setMounted(false); });
    return () => { cancelled = true; };
  }, [isPresented]);
  if (!mounted) return null;
  return <Host style={StyleSheet.absoluteFill} pointerEvents="none">
    <ModalBottomSheet ref={sheet} onDismissRequest={onDismiss} skipPartiallyExpanded sheetGesturesEnabled={false} showDragHandle={false} containerColor={containerColor} properties={{ shouldDismissOnBackPress: dismissible, shouldDismissOnClickOutside: dismissible }}>
      <Column modifiers={[fillMaxHeight()]}>{children}</Column>
    </ModalBottomSheet>
  </Host>;
}
