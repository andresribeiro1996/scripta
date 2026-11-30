import { useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { LibrarySaver } from "@scripta/shared";
import { useFonts } from "expo-font";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { AuthProvider, useAuth } from "../core/auth";
import { VerifyEmailProvider } from "../features/auth/VerifyEmailDialog";
import { isExpoGo } from "../core/expoGo";
import { createAccountLibrarySaver, LibrarySaverContext } from "../features/library/hooks/useLibrary";
import { submitPlayPurchase, SUPPORTER_STATUS_KEY } from "../features/supporters/api";
import { loadBilling } from "../features/supporters/billing";
import { submitUnfinished } from "../features/supporters/supportModel";
import { getLocale, subscribeLocale, useT } from "../i18n";
import { installNativeLocale } from "../i18n/native";
import { FONT_ASSETS } from "../ui/fontAssets";
import { ThemeProvider, useTheme } from "../ui/theme";
import { ToastProvider } from "../ui/ToastHost";
import { useScreenOptions, useSheetOptions } from "../ui/navigation";

void SplashScreen.preventAutoHideAsync();

function AccountRoutes() {
  const { user } = useAuth();
  const userId = user?.id;
  const account = useRef<{ userId: string | undefined; queryClient: QueryClient; saver: LibrarySaver } | null>(null);
  if (!account.current || account.current.userId !== userId) {
    account.current?.saver.dispose();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } });
    account.current = { userId, queryClient, saver: createAccountLibrarySaver(queryClient) };
  }
  const { queryClient, saver } = account.current;
  useEffect(() => {
    let previous = getLocale();
    return subscribeLocale(() => {
      const next = getLocale();
      if (next === previous) return;
      previous = next;
      void queryClient.invalidateQueries();
    });
  }, [queryClient]);
  useEffect(() => {
    if (!userId || isExpoGo) return;
    let cancelled = false;
    void (async () => {
      const billing = await loadBilling();
      if (!billing || cancelled) return;
      const purchases = await billing.unfinished(userId);
      await submitUnfinished(purchases, async (purchase) => {
        await submitPlayPurchase(purchase);
        await queryClient.invalidateQueries({ queryKey: SUPPORTER_STATUS_KEY });
      }, () => cancelled);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, queryClient]);
  return (
    <QueryClientProvider key={userId ?? "public"} client={queryClient}>
      <LibrarySaverContext.Provider value={saver}>
        <ThemedStatusBar />
        <VerifyEmailProvider>
          <RootStack />
        </VerifyEmailProvider>
      </LibrarySaverContext.Provider>
    </QueryClientProvider>
  );
}

// Inside ThemeProvider so the bar contrasts with whichever palette is live —
// a fixed `style="dark"` renders dark glyphs on the dark background.
function ThemedStatusBar() {
  const { mode } = useTheme();
  return <StatusBar style={mode === "dark" ? "light" : "dark"} />;
}

// Also inside ThemeProvider, so the routes that do show a header (gallery, the
// public arena, the shared-link screens) get the same themed chrome as the tab
// stacks. Headers stay off by default: most root routes are full-bleed.
function RootStack() {
  const t = useT();
  const sheet = { ...useSheetOptions(), headerShown: true };
  return (
    <Stack screenOptions={{ ...useScreenOptions(), headerShown: false }}>
      <Stack.Screen name="(app)" />
      <Stack.Screen name="(public)/book/[key]/style" options={{ ...sheet, title: t("shell.cardStyle") }} />
      <Stack.Screen name="(public)/book/[key]/cover" options={{ ...sheet, title: t("shell.cover") }} />
      <Stack.Screen name="(public)/book/[key]/finished" options={{ ...sheet, title: t("shell.finished") }} />
    </Stack>
  );
}

function HideSplash() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return null;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  useEffect(() => {
    if (fontError) console.warn("Couldn't load the bundled fonts; using system fonts.", fontError);
  }, [fontError]);
  const [localeReady, setLocaleReady] = useState(false);
  useEffect(() => {
    installNativeLocale()
      .catch((err: unknown) => console.warn("Couldn't set up the app language.", err))
      .finally(() => setLocaleReady(true));
  }, []);
  if ((!fontsLoaded && !fontError) || !localeReady) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
          <ThemeProvider bundledFonts={fontsLoaded}>
            <HideSplash />
            <ToastProvider>
              <AuthProvider>
                <AccountRoutes />
              </AuthProvider>
            </ToastProvider>
          </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
