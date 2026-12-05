import { BottomSheet } from "@expo/ui";
import { useEffect, useRef, type ReactNode } from "react";
import type { ColorValue } from "react-native";

export type ListSheetProps = { onDismiss: () => void; containerColor: ColorValue; isPresented?: boolean; dismissible?: boolean; children: ReactNode };

export function ListSheet({ isPresented = true, dismissible = true, onDismiss, ...props }: ListSheetProps) {
  const userDismissed = useRef(false);
  const wasPresented = useRef(isPresented);

  useEffect(() => {
    if (isPresented) userDismissed.current = false;
    else if (wasPresented.current && !userDismissed.current) onDismiss();
    wasPresented.current = isPresented;
  }, [isPresented, onDismiss]);

  function handleDismiss() {
    userDismissed.current = true;
    onDismiss();
  }

  return <BottomSheet {...props} onDismiss={handleDismiss} isPresented={isPresented} snapPoints={["full"]} contentPadding={0} shouldDismissOnBackPress={dismissible} shouldDismissOnClickOutside={dismissible} />;
}
