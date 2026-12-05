import { useEffect, useRef, useState } from "react";
import { router, Stack } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { createVoterToken, itemNoun } from "@scripta/shared";
import { useAuth } from "../../core/auth";
import { isPermanentError } from "../../core/apiClient";
import { ActionSheet, Button, ConfirmDialog, Dialog, EmptyState, ErrorState, HeaderActions, IconButton, Input, Screen, Skeleton, SwipeableTabs, Toast, dynamicType, spacing, typography, useTheme } from "../../ui";
import { CharacterHeader } from "../characters/CharacterHeader";
import { AddBookSheet } from "../community/AddBookSheet";
import { deleteTournament, fetchTournament, renameTournament, resolveTiebreak, settleDuelEarly, voteOnDuel } from "./api";
import { arenaViewTabs, matchEmptyCopy, tournamentChampion, votableDuels, type ArenaViewTab } from "./arenaView";
import { ArenaVoteDeck } from "./ArenaVoteDeck";
import { ArenaBooksSheet } from "./ArenaBooksSheet";
import { BracketMap } from "./BracketMap";
import { BracketRounds } from "./BracketRounds";
import { BracketViewToggle, type BracketView } from "./BracketViewToggle";
import { ContentShareSheet } from "../sharing/ContentShareSheet";
import { publicContentUrl } from "../sharing/links";
import { ChampionBanner } from "./ChampionBanner";
import { useLocale, useT } from "../../i18n";
import { openReport } from "../moderation/ReportContentScreen";

const TOKEN_KEY = "arena-voter-token";

export function ArenaViewScreen({ id, onClose }: { id: string; onClose?: () => void }) {
  const locale = useLocale();
  const t = useT();
  const { user } = useAuth();
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const [tab, setTab] = useState<ArenaViewTab | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [settling, setSettling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [name, setName] = useState("");
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [booksOpen, setBooksOpen] = useState(false);
  // Frozen on the first render that has data, never recomputed: casting the
  // last vote empties `votable`, and a landing tab that kept recalculating
  // would yank the pane out from under the finger that just voted.
  const landing = useRef<ArenaViewTab | null>(null);
  // Deliberately not persisted: the classic map is a peek at the shape of
  // the draw, not a way to live in it — at 32 slots its round 1 is 16
  // matches wide. Every visit starts on the round-by-round view.
  const [bracketView, setBracketView] = useState<BracketView>("rounds");
  const [addBook, setAddBook] = useState<{ title: string; author: string; coverUrl?: string | null } | null>(null);
  const [, setTick] = useState(0);

  function openAddBook(book: { title: string; author: string; coverUrl?: string | null }) {
    setBooksOpen(false);
    setAddBook(book);
  }

  useEffect(() => {
    void AsyncStorage.getItem(TOKEN_KEY).then(async (stored) => {
      const next = stored ?? createVoterToken();
      if (!stored) await AsyncStorage.setItem(TOKEN_KEY, next);
      setToken(next);
    });
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const tournament = useQuery({ queryKey: ["arena", id, token], queryFn: () => fetchTournament(id, token!), enabled: Boolean(token), retry: false, refetchInterval: 15_000 });
  const data = tournament.data;
  const isOwner = Boolean(user && data?.ownerUserId === user.id);

  async function action(duelId: string, run: () => Promise<unknown>) {
    setBusy(duelId);
    setError(null);
    try {
      await run();
      await queryClient.invalidateQueries({ queryKey: ["arena"] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("arena.actionFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("delete");
    setError(null);
    try {
      await deleteTournament(id);
      setConfirmingDelete(false);
      if (router.canGoBack()) router.back(); else router.replace("/my-arena" as never);
      void queryClient.invalidateQueries({ queryKey: ["arena", "mine"] });
      void queryClient.invalidateQueries({ queryKey: ["community", "discover"] });
    } catch (reason) {
      setConfirmingDelete(false);
      setError(reason instanceof Error ? reason.message : t("arena.deleteFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function settle(duelId: string) {
    await action(duelId, () => settleDuelEarly(id, duelId));
    setSettling(null);
  }

  if (!token || tournament.isPending) return <Screen bottom top={false} style={styles.centered}><Skeleton height={160} /></Screen>;
  if (tournament.isError || !data) return <Screen bottom top={false} style={styles.centered}><ErrorState title={t("shell.tournamentUnavailable")} body={tournament.error instanceof Error ? tournament.error.message : t("arena.noSuchTournament")} actionLabel={isPermanentError(tournament.error) ? t("shell.notFoundAction") : t("shell.retry")} onAction={isPermanentError(tournament.error) ? () => router.replace("/") : () => void tournament.refetch()} /></Screen>;

  const votable = votableDuels(data.duels);
  const next = votable[0];
  const champion = tournamentChampion(data.bracketSize, data.duels);
  const refresh = () => void tournament.refetch();
  const tabs = arenaViewTabs(data.status, locale);
  // Open on the pane with something to do: the deck when there are votes to
  // cast, the bracket otherwise — landing a finished tournament on "No
  // matches" wasted the one screen that had anything to show.
  landing.current ??= votable.length ? "match" : "bracket";
  const chosen = tab ?? landing.current;
  const activeTab = tabs.some((option) => option.value === chosen) ? chosen : tabs[0]!.value;

  const matchPane = () => {
    const empty = matchEmptyCopy(data.status, data.duels.length > 0, locale);
    // A vote deck owns vertical pan gestures for its own swipe-to-vote, so
    // (unlike the other panes) it can't also sit inside a pull-to-refresh
    // ScrollView — the two would compete for the same drag. It already
    // refetches on the query's own interval instead. The empty state has no
    // competing gesture, so it keeps pull-to-refresh.
    if (next) {
      return (
        <View style={styles.matchWrap}>
          <ArenaVoteDeck
            character={data.subject !== null}
            duel={next}
            disabled={busy === next.id}
            onVote={(workId) => void action(next.id, () => voteOnDuel(id, next.id, token, workId))}
          />
        </View>
      );
    }
    return (
      <ScrollView style={styles.grow} contentContainerStyle={styles.pane} refreshControl={<RefreshControl refreshing={tournament.isRefetching} onRefresh={refresh} />}>
        {champion ? (
          <>
            <Text {...dynamicType} style={[typography.caption, styles.note, { color: colors.textDim }]}>{empty.title}</Text>
            <ChampionBanner champion={champion} character={data.subject !== null} />
          </>
        ) : (
          <EmptyState title={empty.title} body={empty.body} />
        )}
      </ScrollView>
    );
  };

  const bracketPane = () => {
    if (data.status === "seeding") {
      return (
        <ScrollView style={styles.grow} contentContainerStyle={styles.pane} refreshControl={<RefreshControl refreshing={tournament.isRefetching} onRefresh={refresh} />}>
          <EmptyState title={t("arena.beingSeeded")} body={t("arena.pullToRefresh")} />
        </ScrollView>
      );
    }
    if (bracketView === "classic") {
      // The map draws every round at once, so the round bar's chips have
      // nothing to select here — the toggle back is all that pane keeps.
      return (
        <View style={styles.grow}>
          <ScrollView style={styles.grow} contentContainerStyle={styles.list} refreshControl={<RefreshControl refreshing={tournament.isRefetching} onRefresh={refresh} />}>
            <BracketMap
              tournament={data}
              isOwner={isOwner}
              busyDuelId={busy}
              error={error}
              onSettle={setSettling}
              onTiebreak={(duelId, workId) => void action(duelId, () => resolveTiebreak(id, duelId, workId))}
            />
          </ScrollView>
          <View style={[styles.classicBar, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
            <BracketViewToggle to="rounds" onPress={() => setBracketView("rounds")} />
          </View>
        </View>
      );
    }
    // Owns its own ScrollView so its round bar can stay pinned to the
    // bottom of the pane instead of scrolling away with the matches.
    return (
      <BracketRounds
        tournament={data}
        isOwner={isOwner}
        busyDuelId={busy}
        error={error}
        refreshing={tournament.isRefetching}
        onRefresh={refresh}
        onShowClassic={() => setBracketView("classic")}
        onSettle={setSettling}
        onTiebreak={(duelId, workId) => void action(duelId, () => resolveTiebreak(id, duelId, workId))}
      />
    );
  };

  return (
    <Screen bottom top={false}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: data.name,
          headerRight: () => (
            <HeaderActions>
            <IconButton name="share" accessibilityLabel={t("arena.shareTournament")} onPress={() => void action("share", async () => setShareUrl(await publicContentUrl(`/arena/${encodeURIComponent(id)}`)))} />
            <ActionSheet
              title={data.name}
              groups={[
                [{ label: data.slots.length ? t("arena.seeAllItems", { count: data.slots.length, noun: itemNoun(data.subject, data.slots.length, locale) }) : t(data.subject ? "arena.viewCharacters" : "arena.viewBookPool"), icon: "book", onPress: () => setBooksOpen(true) }],
                ...(isOwner ? [[{ label: t("arena.rename"), icon: "edit" as const, onPress: () => { setName(data.name); setRenaming(true); } }], [{ label: t("library.delete"), icon: "delete" as const, destructive: true, onPress: () => setConfirmingDelete(true) }]] : [[{ label: t("community.report"), icon: "info" as const, onPress: () => openReport("tournament", id) }]]),
              ]}
            >
              {(open) => <IconButton accessibilityLabel={t("arena.actionsFor", { name: data.name })} name="more" onPress={open} />}
            </ActionSheet>
            </HeaderActions>
          ),
        }}
      />
      {error ? <Toast visible message={error} tone="error" /> : null}
      {data.subject ? <View style={styles.subjectHeader}><CharacterHeader subject={data.subject} /></View> : null}
      <SwipeableTabs
        accessibilityLabel={t("arena.tournamentView")}
        options={tabs.map((option) => option.value === "match" ? { ...option, badge: votable.length } : option)}
        value={activeTab}
        onChange={setTab}
        renderPage={(pageTab) => pageTab === "match" ? matchPane() : bracketPane()}
      />
      <ContentShareSheet visible={shareUrl !== null} onClose={() => setShareUrl(null)} title={data.name} url={shareUrl} />
      <ArenaBooksSheet id={booksOpen ? id : null} name={data.name} character={Boolean(data.subject)} onAddBook={openAddBook} onClose={() => setBooksOpen(false)} />
      {addBook ? <AddBookSheet book={addBook} onClose={() => setAddBook(null)} /> : null}
      <Dialog visible={renaming} title={t("arena.renameTournament")} onClose={() => setRenaming(false)}><View style={styles.dialog}><Input label={t("arena.tournamentName")} value={name} onChangeText={setName} maxLength={200} /><Button label={t("arena.saveName")} disabled={!name.trim()} loading={busy === "rename"} onPress={() => void action("rename", async () => { await renameTournament(id, name.trim()); setRenaming(false); })} /></View></Dialog>
      <ConfirmDialog visible={confirmingDelete} title={t("arena.deleteTitle", { name: data.name })} body={t("arena.deleteEffectTournament")} confirmLabel={t("library.delete")} destructive loading={busy === "delete"} onConfirm={() => void remove()} onCancel={() => setConfirmingDelete(false)} />
      <ConfirmDialog visible={settling !== null} title={t("arena.settleTitle")} body={t("arena.settleBody")} confirmLabel={t("arena.settle")} destructive loading={settling !== null && busy === settling} onConfirm={() => settling && void settle(settling)} onCancel={() => setSettling(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  // No padding on the screen itself — the tab strip, the match rows and the
  // bottom strip all run edge to edge, the way the home feed and library do.
  // Each pane carries its own gutter instead.
  centered: { padding: spacing.lg, gap: spacing.md },
  grow: { flex: 1 },
  subjectHeader: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  pane: { gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.huge, flexGrow: 1, justifyContent: "center" },
  matchWrap: { flex: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, justifyContent: "center" },
  list: { gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.huge, flexGrow: 1 },
  // The same bottom strip the round rail sits in, so the toggle keeps its
  // place between the two views.
  classicBar: { position: "absolute", left: 0, right: 0, bottom: 0, minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: spacing.lg, borderTopWidth: 1 },
  note: { textAlign: "center", fontWeight: "700" },
  dialog: { gap: spacing.md },
});
