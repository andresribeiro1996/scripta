import { BottomSheet } from "@expo/ui";
import type { ReactNode } from "react";
import type { ColorValue } from "react-native";

export type ListSheetProps = { onDismiss: () => void; containerColor: ColorValue; isPresented?: boolean; dismissible?: boolean; children: ReactNode };

export function ListSheet({ isPresented = true, dismissible = true, ...props }: ListSheetProps) {
  return <BottomSheet {...props} isPresented={isPresented} snapPoints={["full"]} contentPadding={0} shouldDismissOnBackPress={dismissible} shouldDismissOnClickOutside={dismissible} />;
}
