import { Redirect, Stack } from "expo-router";
import { useAuth } from "../core/auth";
import { SupportScreen } from "../features/supporters/SupportScreen";
import { useT } from "../i18n";

export default function SupportPage() {
  const t = useT();
  const { user, ready } = useAuth();
  if (ready && !user) return <Redirect href={{ pathname: "/login", params: { returnTo: "/support" } }} />;
  return <><Stack.Screen options={{ headerShown: true, title: t("supporters.title") }} /><SupportScreen /></>;
}
