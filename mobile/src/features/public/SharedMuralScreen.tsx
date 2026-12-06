import { useMemo } from "react";
import { router, Stack } from "expo-router";
import { isPermanentError } from "../../core/apiClient";
import { useAuth } from "../../core/auth";
import { isSameUsername } from "../moderation/owner";
import { ReportMenu } from "../moderation/ReportContentScreen";
import { ensureBookBlockHeights, muralThemeId, type Mural } from "@scripta/shared";
import { useQuery } from "@tanstack/react-query";
import { ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { EmptyState, ErrorState, Skeleton } from "../../ui";
import { MuralScreen } from "../murals/MuralScreen";
import { spacing, typography, useTheme } from "../../ui/theme";
import type { GalleryImage } from "../gallery/api";
import { useT } from "../../i18n";
import { MuralCanvas } from "../murals";
import type { Tierlist } from "../tierlists/api";
import { reconstructBooks, reconstructTierlists } from "./adapters";
import { fetchSharedMural } from "./api";
import { SharedHeader } from "./SharedHeader";

export function SharedMuralScreen({ token }: { token: string }) {
  const t = useT();
  const { colors } = useTheme();
  const { user } = useAuth();
  const query = useQuery({ queryKey: ["shared-mural", token], queryFn: () => fetchSharedMural(token), enabled: Boolean(token), retry: false });
  const books = useMemo(() => query.data ? reconstructBooks(query.data.books, query.data.currentlyReading, query.data.highlights) : [], [query.data]);
  const images = useMemo<GalleryImage[]>(() => Object.entries(query.data?.imageUrls ?? {}).filter((entry): entry is [string, string] => entry[1] !== null).map(([id, url]) => ({ id, url, filename: "", mimeType: "", width: 0, height: 0, byteSize: 0, createdAt: "" })), [query.data]);
  const tierlists = useMemo<Tierlist[]>(() => reconstructTierlists(query.data?.tierlists ?? {}), [query.data]);

  if (query.isPending) return <View style={[styles.center, { backgroundColor: colors.background }]}><SharedHeader title={t("shell.loading")} /><Skeleton height={180} /></View>;
  if (query.isError || !query.data) return <View style={[styles.center, { backgroundColor: colors.background }]}><SharedHeader title={t("sharing.muralUnavailable")} /><ErrorState title={t("sharing.muralUnavailable")} body={t("sharing.linkInvalidOrInactive")} actionLabel={isPermanentError(query.error) ? t("shell.notFoundAction") : t("shell.retry")} onAction={isPermanentError(query.error) ? () => router.replace("/") : () => void query.refetch()} /></View>;
  const mural: Mural = { ...query.data.mural, blocks: ensureBookBlockHeights(query.data.mural.blocks), coverImageId: undefined, coverImageUrl: query.data.mural.coverImageUrl ?? undefined, shareToken: null, shareUrl: null, folderId: null, createdAt: "", updatedAt: "" };
  return <MuralScreen bottom theme={muralThemeId(mural.theme)}>
    <SharedHeader title={mural.name} />
    {isSameUsername(query.data.profile?.username, user?.username) ? null : <Stack.Screen options={{ headerRight: () => <ReportMenu targetType="mural" targetKey={token} title={mural.name} /> }} />}
    <ScrollView contentContainerStyle={styles.screen}>
    {mural.blocks.length ? <MuralCanvas mural={mural} books={books} images={images} tierlists={tierlists} profile={query.data.profile} shelfThemeOverride={query.data.shelfTheme} statsOverride={query.data.stats} /> : <EmptyState title={t("sharing.muralEmpty")} />}
    </ScrollView>
  </MuralScreen>;
}

const styles = StyleSheet.create({
  screen: { padding: spacing.lg },
  center: { flex: 1, justifyContent: "center", padding: spacing.lg },
});
