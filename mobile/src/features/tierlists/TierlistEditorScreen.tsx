import { RankingMethodSelector } from "./RankingMethodSelector";
import { useEffect, useMemo, useRef, useState } from "react";
import { Stack, router } from "expo-router";
import { ballotBoard, booksByWork, characterBooks, createTier, filterBooks, workIdOf, type AggregationMode, type TierlistData } from "@scripta/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { apiClient, ApiError } from "../../core/api";
import { useLibrary, useWorkBooks } from "../library";
import { ActionSheet, type ActionItem, Button, ConfirmDialog, Dialog, EditorHeading, EmptyState, ErrorState, Fab, HeaderActions, IconButton, Input, SaveStateButton, Screen, Sheet, Skeleton, SwipeableTabs, Toast, dynamicType, spacing, typography, useTheme, useUnsavedChangesGuard } from "../../ui";
import { deleteTierlist, fetchMyBallot, fetchTierlistResults, fetchVotingBoard, openVoting, renderTierlistShareVideo, setVotingState, updateTierlist, type Tierlist } from "./api";
import { moveBookTo, votingBooks } from "./tierBoardData";
import { TierBoard, TierHead } from "./TierBoard";
import { TierlistResults } from "./TierlistResults";
import { TierSortDeck } from "./TierSortDeck";
import { TierlistShareImage } from "./TierlistShareImage";
import { CharacterHeader } from "../characters/CharacterHeader";
import { ContentShareSheet } from "../sharing/ContentShareSheet";
import { publicContentUrl } from "../sharing/links";
import { useT } from "../../i18n";

type EditorView = "sort" | "board" | "results";

export function TierlistEditorScreen({ tierlist, onUpdated, startInRank = false }: { tierlist: Tierlist; onUpdated: (tierlist: Tierlist) => void; startInRank?: boolean }) {
  const t = useT();
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState(tierlist);
  const [name, setName] = useState(tierlist.name);
  const [data, setData] = useState<TierlistData>(tierlist.data);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [bookSearch, setBookSearch] = useState("");
  const [view, setView] = useState<EditorView>(startInRank && tierlist.voteCode === null && tierlist.data.pool.length > 0 ? "sort" : "board");
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingVoting, setConfirmingVoting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkAttempt, setLinkAttempt] = useState(0);
  const [imageReady, setImageReady] = useState(false);
  const rowBoundaries = useRef<number[]>([]);
  const [shareView, setShareView] = useState<"board" | "results">("board");
  const [resultMode, setResultMode] = useState<AggregationMode>("average");
  const library = useLibrary();
  const libraryBooks = useWorkBooks(library.data);
  const board = useQuery({ queryKey: ["tierlists", "voting", current.voteCode], queryFn: () => fetchVotingBoard(current.voteCode!), enabled: Boolean(current.voteCode), retry: false });
  const results = useQuery({ queryKey: ["tierlists", "results", current.id], queryFn: () => fetchTierlistResults(current.id), enabled: Boolean(current.voteCode), retry: false });
  // Opening voting blanks the tier list document and keeps the owner's own
  // ranking as a seeded ballot, so `data` alone renders an empty board for
  // someone who spent an evening sorting it.
  const myBallot = useQuery({ queryKey: ["tierlists", "ballot", current.voteCode], queryFn: async () => {
    try { return await fetchMyBallot(current.voteCode!); }
    catch (reason) { if (reason instanceof ApiError && reason.status === 404) return null; throw reason; }
  }, enabled: Boolean(current.voteCode), retry: false });

  // Keyed on the server's own version, not the object: a background refetch
  // hands back an equal-but-new tierlist, and resetting on that threw away
  // whatever was sorted or dragged since the last save.
  useEffect(() => { setCurrent(tierlist); setName(tierlist.name); setData(tierlist.data); }, [tierlist.id, tierlist.updatedAt]);
  useEffect(() => {
    if (!sharing || !current.voteCode) return;
    let active = true;
    void publicContentUrl(`/vote/${current.voteCode}`).then((url) => { if (active) { setShareUrl(url); setLinkError(null); } }).catch((reason) => { if (active) setLinkError(reason instanceof Error ? reason.message : t("sharing.publicLinkFailed")); });
    return () => { active = false; };
  }, [sharing, current.voteCode, linkAttempt]);

  async function run(action: () => Promise<Tierlist>) {
    setBusy(true);
    setError(null);
    try {
      const updated = await action();
      setCurrent(updated);
      setName(updated.name);
      setData(updated.data);
      onUpdated(updated);
      await queryClient.invalidateQueries({ queryKey: ["tierlists"] });
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("tierlists.saveFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await deleteTierlist(current.id);
      void queryClient.invalidateQueries({ queryKey: ["community", "discover"] });
      setConfirmingDelete(false);
      setDeleted(true);
    } catch (reason) {
      setConfirmingDelete(false);
      setError(reason instanceof Error ? reason.message : t("arena.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }

  async function openCommunityVoting(access: "anonymous" | "members") {
    setBusy(true);
    setError(null);
    try {
      if (JSON.stringify(data) !== JSON.stringify(current.data)) {
        const saved = await updateTierlist(current.id, { data });
        setCurrent(saved);
        onUpdated(saved);
      }
      const { tierlist: published } = await openVoting(current.id, access);
      setCurrent(published);
      setData(published.data);
      onUpdated(published);
      setView("board");
      setConfirmingVoting(false);
      setSharing(true);
      await queryClient.invalidateQueries({ queryKey: ["tierlists"] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("tierlists.openVotingFailed"));
    } finally {
      setBusy(false);
    }
  }

  const voteViews = [{ value: "board", label: t("tierlists.myBoard") }, { value: "results", label: t("tierlists.community") }] as const;
  const frozen = current.voteCode !== null;
  const votingBookList = useMemo(() => votingBooks(board.data?.books ?? []), [board.data?.books]);
  const subject = current.subject;
  const characterList = useMemo(() => subject ? characterBooks(subject) : null, [subject]);
  const books = characterList ?? (frozen && board.data ? votingBookList : libraryBooks);
  const addableBooks = useMemo(() => [...booksByWork(libraryBooks).values()], [libraryBooks]);
  const used = new Set([...data.pool, ...data.tiers.flatMap((tier) => tier.workIds)]);
  const availableBooks = filterBooks(addableBooks, bookSearch, "all").filter((book) => !used.has(workIdOf(book) ?? ""));
  const myPlacements = myBallot.data?.placements ?? null;
  const boardData = frozen && board.data ? ballotBoard(board.data.board, myPlacements ?? []) : data;
  const dirty = !frozen && JSON.stringify(data) !== JSON.stringify(current.data);
  const discardDialog = useUnsavedChangesGuard(dirty && !deleted);
  useEffect(() => {
    if (!deleted) return;
    if (router.canGoBack()) router.back(); else router.replace("/my-arena" as never);
    return () => { queryClient.setQueryData<Tierlist[]>(["tierlists"], (items = []) => items.filter((item) => item.id !== current.id)); };
  }, [deleted]);
  const deleteGroup: ActionItem[] = [{ label: t("library.delete"), icon: "delete", destructive: true, onPress: () => setConfirmingDelete(true) }];
  const placed = data.tiers.reduce((sum, tier) => sum + tier.workIds.length, 0);
  const changeData = setData;
  const save = () => run(() => updateTierlist(current.id, { data }));
  const shareDataError = frozen ? board.error ?? (shareView === "results" ? results.error : myBallot.error) : characterList ? null : library.error;
  const shareDataReady = frozen ? Boolean(board.data) && (shareView === "results" ? Boolean(results.data) : !myBallot.isPending && !myBallot.isError) : Boolean(characterList) || !library.isPending && !library.isError;
  const showShare = () => { setShareUrl(null); setLinkError(null); setImageReady(false); setShareView(view === "results" ? "results" : "board"); setSharing(true); };
  const actionGroups: ActionItem[][] = frozen
    ? [
      [{ label: t(current.votingOpen ? "tierlists.closeVoting" : "tierlists.reopenVoting"), icon: current.votingOpen ? "lock" : "vote", onPress: () => void run(() => setVotingState(current.id, { open: !current.votingOpen })) }],
      [{ label: t(current.voteAccess === "anonymous" ? "tierlists.requireMembers" : "tierlists.allowAnyone"), icon: current.voteAccess === "anonymous" ? "community" : "public", onPress: () => void run(() => setVotingState(current.id, { access: current.voteAccess === "anonymous" ? "members" : "anonymous" })) }],
      deleteGroup,
    ]
    : [
      [{ label: t("arena.rename"), icon: "edit", onPress: () => setRenaming(true) }],
      [
        ...(subject ? [] : [{ label: t("tierlists.addBooks"), icon: "add" as const, onPress: () => setAdding(true) }]),
        { label: t("tierlists.addTier"), icon: "tierlist", onPress: () => setData((value) => ({ ...value, tiers: [...value.tiers, createTier(t("tierlists.newTier"), "#8a8580")] })) },
      ],
      [{ label: t("tierlists.openVoting"), icon: "vote", onPress: () => setConfirmingVoting(true) }],
      deleteGroup,
    ];

  return <Screen top={false} style={styles.screen}>
    {discardDialog}
    <Stack.Screen options={{
      headerShown: true,
      title: "",
      headerLargeTitleEnabled: false,
      headerRight: () => <HeaderActions>
        {!frozen ? <SaveStateButton busy={busy} unsaved={dirty} onPress={() => void save()} /> : null}
        <IconButton accessibilityLabel={t("tierlists.shareTierlist")} name="share" onPress={showShare} />
        <ActionSheet title={current.name} groups={actionGroups}>{(open) => <IconButton accessibilityLabel={t("tierlists.tierlistActions")} name="more" onPress={open} />}</ActionSheet>
      </HeaderActions>,
    }} />
    {error ? <Toast visible message={error} tone="error" /> : null}
    <EditorHeading name={current.name} accessibilityLabel={t("tierlists.renameTierlistLabel", { name: current.name })} onRename={frozen ? undefined : () => setRenaming(true)} />
    {subject ? <CharacterHeader subject={subject} /> : null}
    {!frozen ? view === "sort" ? <Pressable accessibilityRole="button" accessibilityLabel={t("tierlists.backToBoard")} onPress={() => { setSelectedWorkId(null); setView("board"); }}><Text {...dynamicType} style={[typography.body, { color: colors.accent }]}>{t("tierlists.boardLink")}</Text></Pressable> : <Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t(busy ? "tierlists.rankedSaving" : dirty ? "tierlists.rankedUnsaved" : "tierlists.rankedSaved", { ranked: placed, total: placed + data.pool.length })}</Text> : null}
    {frozen ? board.isPending || myBallot.isPending ? <Skeleton height={180} /> : board.isError ? <ErrorState title={t("tierlists.boardUnavailable")} actionLabel={t("shell.retry")} onAction={() => void board.refetch()} /> : myBallot.isError ? <ErrorState title={t("tierlists.votesUnavailable")} actionLabel={t("shell.retry")} onAction={() => void myBallot.refetch()} /> : <SwipeableTabs accessibilityLabel={t("tierlists.tierlistView")} options={voteViews} value={view === "results" ? "results" : "board"} onChange={setView} renderPage={(page, active) => page === "results" ? results.isPending ? <View style={styles.tabPage}><Skeleton height={140} /></View> : results.isError ? <ErrorState title={t("tierlists.resultsUnavailable")} actionLabel={t("shell.retry")} onAction={() => void results.refetch()} /> : <TierlistResults histogram={results.data.histogram} tiers={board.data.board.tiers} pool={board.data.board.pool} books={books} ballotCount={results.data.ballotCount} eligibleVoteCount={board.data.board.eligibleVoteCount} votingOpen={current.votingOpen} promoted={Boolean(current.promotedAt)} ownPlacements={myPlacements ?? []} active={active} mode={resultMode} onModeChange={setResultMode} /> : <View style={styles.boardPage}><TierHead><Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t(current.promotedAt ? "tierlists.statusPermanent" : current.votingOpen ? "tierlists.votingOpen" : "tierlists.votingClosed")}</Text><Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t("tierlists.rankedOf", { ranked: boardData.tiers.reduce((sum, tier) => sum + tier.workIds.length, 0), total: boardData.tiers.reduce((sum, tier) => sum + tier.workIds.length, 0) + boardData.pool.length })}</Text></TierHead><TierBoard data={boardData} books={books} onChange={() => {}} structureEditable={false} poolLabel={t("tierlists.unranked")} bottomClearance={76} /></View>} /> : !characterList && library.isPending ? <Skeleton height={180} /> : !characterList && library.isError ? <ErrorState body={t("arena.libraryLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void library.refetch()} /> : view === "sort" ? <TierSortDeck data={data} books={books} selectedWorkId={selectedWorkId} onAssign={(workId, tierId) => { changeData(moveBookTo(data, workId, tierId)); if (selectedWorkId || (data.pool.length === 1 && data.pool.includes(workId))) { setSelectedWorkId(null); setView("board"); } }} /> : <TierBoard data={data} books={books} onChange={changeData} structureEditable poolLabel={t("tierlists.pool")} bottomClearance={76} onReassign={(workId) => { setSelectedWorkId(workId); setView("sort"); }} />}
    {!frozen && view === "board" && data.pool.length === 0 ? <View style={styles.complete}><Text {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{t(subject ? "tierlists.allCharactersRanked" : "tierlists.allBooksRanked")}</Text><Button label={dirty ? t("tierlists.saveBoard") : t("shell.saved")} disabled={!dirty} loading={busy} onPress={() => void save()} /></View> : null}
    {view === "board" && (frozen ? current.votingOpen && !current.promotedAt && !board.isPending && !myBallot.isPending && !board.isError && !myBallot.isError : data.pool.length > 0) ? <Fab icon="tierlist" label={frozen ? myPlacements?.length ? boardData.pool.length ? t("tierlists.continueRanking") : t("tierlists.editVotes") : t("tierlists.rankYourVotes") : t("tierlists.rankLeft", { count: data.pool.length })} onPress={frozen ? () => router.push(`/vote/${current.voteCode}?rank=1` as never) : () => setView("sort")} /> : null}
    <Sheet visible={adding} title={t("tierlists.addBooks")} onClose={() => setAdding(false)}>
      <Input label={t("arena.searchBooks")} value={bookSearch} onChangeText={setBookSearch} placeholder={t("arena.titleOrAuthor")} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      <FlatList data={availableBooks} keyExtractor={(book) => workIdOf(book) ?? ""} style={styles.picker} ListEmptyComponent={<EmptyState title={bookSearch ? t("arena.nothingMatches") : t("tierlists.noBooksToAdd")} />} renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={t("tierlists.addBook", { title: String(item.Title ?? t("library.untitled")) })} onPress={() => { const workId = workIdOf(item); if (workId) setData((value) => ({ ...value, pool: [...value.pool, workId] })); }} style={styles.bookRow}><Text numberOfLines={1} {...dynamicType} style={[typography.body, { color: colors.text }]}>{String(item.Title ?? t("library.untitled"))}</Text></Pressable>} />
    </Sheet>
    <Dialog visible={renaming} title={t("tierlists.renameTierlist")} onClose={() => setRenaming(false)}>
      <View style={styles.dialog}><Input label={t("tierlists.name")} value={name} onChangeText={setName} maxLength={200} /><Button label={t("arena.saveName")} loading={busy} onPress={() => void run(() => updateTierlist(current.id, { name: name.trim() || current.name })).then((okay) => { if (okay) setRenaming(false); })} /></View>
    </Dialog>
    <ConfirmDialog visible={confirmingDelete} title={t("arena.deleteTitle", { name: current.name })} body={t("arena.deleteEffectTierlist")} confirmLabel={t("library.delete")} destructive loading={deleting} onConfirm={() => void remove()} onCancel={() => setConfirmingDelete(false)} />
    <Dialog visible={confirmingVoting} title={t("tierlists.openVoting")} onClose={() => setConfirmingVoting(false)}>
      <View style={styles.dialog}>
        <Text {...dynamicType} style={[typography.body, { color: colors.textDim }]}>{t(subject ? "tierlists.openVotingBodyCharacters" : "tierlists.openVotingBodyBooks", { name: current.name })}</Text>
        <Button label={t("tierlists.openToAnyone")} loading={busy} onPress={() => void openCommunityVoting("anonymous")} />
        <Button label={t("tierlists.membersOnly")} variant="secondary" loading={busy} onPress={() => void openCommunityVoting("members")} />
      </View>
    </Dialog>
    <ContentShareSheet rowBoundaries={() => rowBoundaries.current} visible={sharing} onClose={() => setSharing(false)} title={current.name} description={dirty ? t("tierlists.unsavedShare") : undefined} url={shareUrl} createLinkForPost={current.voteCode ? () => publicContentUrl(`/vote/${current.voteCode}`) : undefined} linkError={linkError} onRetryLink={() => setLinkAttempt((value) => value + 1)} onEnableLink={!frozen ? async () => { setSharing(false); setConfirmingVoting(true); } : undefined} enableLinkLabel={t("tierlists.openVoting")} imageReady={imageReady && shareDataReady && !shareDataError} onExportVideo={frozen ? (pngUri) => renderTierlistShareVideo(current.id, pngUri) : undefined} previewControls={<>{shareDataError ? <ErrorState body={shareDataError.message} actionLabel={t("tierlists.retryPreview")} onAction={() => { void (frozen ? board.refetch() : library.refetch()); if (frozen) { void results.refetch(); void myBallot.refetch(); } }} /> : frozen && results.data?.ballotCount ? <View style={styles.shareOptions}><Button label={t("tierlists.myRanking")} variant={shareView === "board" ? "primary" : "secondary"} onPress={() => { if (shareView !== "board") { setImageReady(false); setShareView("board"); } }} /><Button label={t("tierlists.community")} variant={shareView === "results" ? "primary" : "secondary"} onPress={() => { if (shareView !== "results") { setImageReady(false); setShareView("results"); } }} /></View> : undefined}{shareView === "results" ? <View style={{ flexDirection: "row" }}><RankingMethodSelector mode={resultMode} onChange={(next) => { if (next !== resultMode) { setImageReady(false); setResultMode(next); } }} /></View> : null}</>}>
      <TierlistShareImage key={`${shareView}:${resultMode}`} title={current.name} subject={subject} data={shareView === "results" && board.data ? { tiers: board.data.board.tiers.map((tier) => ({ ...tier, workIds: [] })), pool: board.data.board.pool } : boardData} books={books} community={shareView === "results"} histogram={results.data?.histogram} ballotCount={results.data?.ballotCount} mode={resultMode} onReadyChange={setImageReady} onRowBoundaries={(ys) => { rowBoundaries.current = ys; }} />
    </ContentShareSheet>
  </Screen>;
}

const styles = StyleSheet.create({
  screen: { padding: spacing.lg, gap: spacing.md },
  strong: { fontWeight: "700" },
  complete: { gap: spacing.sm },
  tabPage: { paddingTop: spacing.lg },
  boardPage: { flex: 1, gap: spacing.sm, paddingTop: spacing.lg },
  picker: { maxHeight: 440 },
  bookRow: { minHeight: 48, justifyContent: "center", paddingVertical: spacing.sm },
  dialog: { gap: spacing.md },
  shareOptions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: spacing.sm },
});
