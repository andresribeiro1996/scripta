import { useLocalSearchParams } from "expo-router";
import type { ReportTargetType } from "@scripta/shared/moderation";
import { ReportContentScreen } from "../features/moderation/ReportContentScreen";

export default function ReportContentPage() {
  const { type, key } = useLocalSearchParams<{ type: string; key: string }>();
  return <ReportContentScreen targetType={type as ReportTargetType} targetKey={key} />;
}
