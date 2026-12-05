import { useRef, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { Redirect, Stack } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text } from "../../ui/Text";
import { ApiError } from "../../core/apiClient";
import { useAuth } from "../../core/auth";
import { Button, EmptyState, ErrorState, Screen, Skeleton, dynamicType, minimumTouchTarget, spacing, typography, useTheme, useToast } from "../../ui";
import { useT } from "../../i18n";
import { AuthorAvatar } from "../community/AuthorAvatar";
import { fetchBlockedUsers, unblockUser } from "../community/api";
import { NEW_GAMES_QUERY_KEY } from "../home/HomeNewGames";

export function BlockedPeopleScreen() {
  const t = useT();
  const { colors } = useTheme();
  const { user, ready } = useAuth();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const running = useRef(false);
  const query = useQuery({ queryKey: ["community", "blocks"], queryFn: fetchBlockedUsers, enabled: Boolean(user) });
  if (ready && !user) return <Redirect href={{ pathname: "/login", params: { returnTo: "/blocked-people" } }} />;

  async function unblock(username: string) {
    if (running.current) return;
    running.current = true;
    setPending(username);
    try {
      try {
        await unblockUser(username);
      } catch (failure) {
        show(failure instanceof ApiError ? failure.message : t("settings.unblockFailed"), "error");
        return;
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["community"] }), queryClient.invalidateQueries({ queryKey: ["topShelf"] }), queryClient.invalidateQueries({ queryKey: NEW_GAMES_QUERY_KEY })]);
    } finally {
      running.current = false;
      setPending(null);
    }
  }

  return (
    <Screen top={false} bottom>
      <Stack.Screen options={{ headerShown: true, title: t("settings.blockedPeople") }} />
      {query.isPending ? (
        <View style={styles.content}><Skeleton height={56} /></View>
      ) : query.isError ? (
        <ErrorState body={t("settings.blockedPeopleLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void query.refetch()} />
      ) : (
        <FlatList
          data={query.data}
          keyExtractor={(item) => item.username}
          contentContainerStyle={styles.content}
          ListEmptyComponent={<EmptyState title={t("settings.blockedPeopleEmpty")} />}
          renderItem={({ item }) => (
            <View style={[styles.row, { borderColor: colors.border }]}>
              <AuthorAvatar username={item.username} avatarUrl={item.avatarUrl} size={32} />
              <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.name, { color: colors.text }]}>@{item.username}</Text>
              <Button label={t("settings.unblock")} variant="secondary" loading={pending === item.username} disabled={pending !== null} onPress={() => void unblock(item.username)} />
            </View>
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { flex: 1 },
});
