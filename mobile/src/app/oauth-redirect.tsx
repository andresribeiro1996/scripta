import { Redirect } from "expo-router";

export default function OAuthRedirectRoute() {
  return <Redirect href="/login" />;
}
