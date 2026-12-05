import { RNHostView } from "@expo/ui";
import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Text } from "../../ui/Text";
import { Button, EmptyState, ErrorState, IconButton, Input, ListSheet, SheetHeader, Skeleton, dynamicType, captionHitSlop, minimumTouchTarget, spacing, typography, useDismissThen, useTheme } from "../../ui";
import { AuthorAvatar } from "../community/AuthorAvatar";
import { SupporterGlyph } from "../supporters/SupporterGlyph";
import { useAuth } from "../../core/auth";
import { addActivityComment, deleteActivityComment, fetchActivityComments } from "../community/api";
import { useSkipEmptyPages } from "./FeedRow";
import { relativeTime } from "@scripta/shared/community";
import { ENGAGEMENT_QUERY_KEY } from "./useHomeActions";
import { useLocale, useT } from "../../i18n";
import { openReport } from "../moderation/ReportContentScreen";
import { useBlockPerson } from "../moderation/useBlockPerson";

export function CommentsSheet({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const key = ["community", "comments", user?.id, id];
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(true);
  const dismiss = useDismissThen(open, () => { setOpen(false); if (process.env.EXPO_OS !== "ios") onClose(); });
  const query = useInfiniteQuery({ queryKey: key, queryFn: ({ pageParam }) => fetchActivityComments(id, pageParam), initialPageParam: undefined as string | undefined, getNextPageParam: (last) => last.nextCursor ?? undefined });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  useSkipEmptyPages(query, items.length);
  const refresh = async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: ENGAGEMENT_QUERY_KEY })]); };
  const send = useMutation({ mutationFn: () => addActivityComment(id, draft.trim()), onSuccess: async () => { setDraft(""); await refresh(); } });
  const remove = useMutation({ mutationFn: deleteActivityComment, onSuccess: refresh });
  const block = useBlockPerson();
  const dropAuthor = (username: string) => queryClient.setQueryData<InfiniteData<Awaited<ReturnType<typeof fetchActivityComments>>>>(key, (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.filter((comment) => comment.author.username !== username) })) });
  const error = send.error ?? remove.error;
  return <ListSheet isPresented={open} onDismiss={() => { onClose(); dismiss.onDismiss(); }} containerColor={colors.surface} dismissible={!send.isPending}>
    <RNHostView><KeyboardAvoidingView behavior={process.env.EXPO_OS === "ios" ? "padding" : "height"} style={{ width: Math.min(width, 560), alignSelf: "center", flexGrow: 1, height: 0, paddingHorizontal: spacing.lg, paddingBottom: Math.max(insets.bottom, spacing.lg) }}>
      {block.dialog}
      <SheetHeader title={t("community.comments")} onClose={onClose} />
      <Text {...dynamicType} style={[typography.caption, { color: colors.textDim, paddingBottom: spacing.md }]}>{title}</Text>
      <FlatList style={styles.list} data={items} keyExtractor={(item) => item.id} keyboardShouldPersistTaps="handled" renderItem={({ item }) => <View style={[styles.comment, { borderBottomColor: colors.border }]}>
        <AuthorAvatar username={item.author.username} avatarUrl={item.author.avatarUrl} />
        <View style={styles.copy}><View accessible accessibilityLabel={item.author.supporter ? `${item.author.username}, ${t("supporters.label")}` : undefined} style={styles.author}><Text {...dynamicType} style={[typography.caption, { color: colors.textDim, flexShrink: 1 }]}>{item.author.username} · {relativeTime(item.createdAt, locale)}</Text>{item.author.supporter ? <SupporterGlyph /> : null}</View><Text selectable {...dynamicType} style={[typography.body, { color: colors.text }]}>{item.text}</Text>{item.own ? null : <View style={styles.actions}><Pressable accessibilityRole="button" accessibilityLabel={t("community.report")} hitSlop={captionHitSlop} onPress={() => dismiss.then(() => openReport("comment", item.id))}><Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t("community.report")}</Text></Pressable>{user ? <Pressable accessibilityRole="button" accessibilityLabel={t("community.block")} accessibilityState={{ disabled: block.busy }} disabled={block.busy} hitSlop={captionHitSlop} onPress={() => block.ask(item.author.username, () => dropAuthor(item.author.username))}><Text {...dynamicType} style={[typography.caption, { color: colors.danger }]}>{t("community.block")}</Text></Pressable> : null}</View>}</View>
        {item.own ? <IconButton name="delete" accessibilityLabel={t("community.deleteComment")} disabled={remove.isPending} onPress={() => remove.mutate(item.id)} /> : null}
      </View>} ListEmptyComponent={query.isPending ? <Skeleton height={80} /> : query.isError ? <ErrorState body={t("community.commentsLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void query.refetch()} /> : query.hasNextPage ? undefined : <EmptyState title={t("community.startConversation")} body={t("community.beFirstToComment")} />} ListFooterComponent={query.isFetchingNextPage ? <Skeleton height={48} /> : query.isFetchNextPageError ? <ErrorState body={t("community.moreCommentsLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void query.fetchNextPage()} /> : undefined} onEndReached={() => { if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) void query.fetchNextPage(); }} />
      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error instanceof Error ? error.message : t("community.commentSaveFailed")}</Text> : null}
      <View style={styles.composer}><Input accessibilityLabel={t("community.yourComment")} placeholder={t("community.commentPlaceholder")} multiline numberOfLines={3} style={{ minHeight: minimumTouchTarget + 2, maxHeight: 120 }} maxLength={1500} value={draft} editable={!send.isPending} onChangeText={setDraft} /><Button label={t("community.postComment")} loading={send.isPending} disabled={!draft.trim() || send.isPending} onPress={() => send.mutate()} /></View>
    </KeyboardAvoidingView></RNHostView>
  </ListSheet>;
}

const styles = StyleSheet.create({ list: { flex: 1 }, comment: { flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.md, borderBottomWidth: 1 }, copy: { flex: 1, gap: spacing.xs }, author: { flexDirection: "row", alignItems: "center", gap: spacing.xs }, actions: { flexDirection: "row", gap: spacing.lg }, composer: { gap: spacing.sm, paddingTop: spacing.sm } });
