import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_SUPPORT_AMOUNT, type SupportAmount } from "@scripta/shared/supporters";
import { intlLocale } from "@scripta/shared/i18n";
import { ApiError } from "../../core/apiClient";
import { useAuth } from "../../core/auth";
import { Button, Screen, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { useLocale, useT } from "../../i18n";
import { fetchSupporterStatus, submitPlayPurchase, SUPPORTER_STATUS_KEY } from "./api";
import { loadBilling } from "./billing";
import { SupporterGlyph } from "./SupporterGlyph";
import { SupporterMarkSetting } from "./SupporterMarkSetting";
import { recheckUntilRecorded, shouldRetry, supportButtons } from "./supportModel";

export function SupportScreen() {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [amount, setAmount] = useState<SupportAmount>(DEFAULT_SUPPORT_AMOUNT);
  const [busy, setBusy] = useState(false);
  const [received, setReceived] = useState(false);
  const [error, setError] = useState("");
  const status = useQuery({ queryKey: SUPPORTER_STATUS_KEY, queryFn: fetchSupporterStatus });
  const play = useQuery({
    queryKey: ["supporters", "play-products"],
    queryFn: async () => {
      const billing = await loadBilling();
      return billing ? { billing, products: await billing.products() } : null;
    },
  });

  const buttons = play.data ? supportButtons(play.data.products) : [];
  const selected = buttons.find((button) => button.amount === amount) ?? buttons[0];
  const available = Boolean(status.data?.play && selected && play.data);
  const settled = status.isFetched && play.isFetched;
  const until = status.data?.supporterUntil
    ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long" }).format(new Date(status.data.supporterUntil))
    : null;

  async function give() {
    if (!play.data || !selected || !user || busy) return;
    setBusy(true);
    setError("");
    setReceived(false);
    try {
      const purchase = await play.data.billing.buy(selected.productId, user.id);
      if (!purchase) return;
      try {
        await submitPlayPurchase(purchase);
        await queryClient.invalidateQueries({ queryKey: SUPPORTER_STATUS_KEY });
      } catch (reason) {
        if (!shouldRetry(reason)) throw reason;
        setReceived(true);
        let recorded = false;
        try {
          recorded = await recheckUntilRecorded(() => submitPlayPurchase(purchase), () => !mounted.current);
        } catch (recheckFailure) {
          setReceived(false);
          throw recheckFailure;
        }
        if (recorded) {
          setReceived(false);
          await queryClient.invalidateQueries({ queryKey: SUPPORTER_STATUS_KEY });
        }
      }
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : t("supporters.purchaseFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen top={false} bottom>
      <ScrollView contentContainerStyle={styles.page}>
        <Text style={[typography.body, { color: colors.text }]}>{t("supporters.body")}</Text>
        <Text style={[typography.caption, { color: colors.textDim }]}>{t("supporters.note")}</Text>
        {received ? <Text accessibilityLiveRegion="polite" style={[typography.body, styles.strong, { color: colors.text }]}>{t("supporters.received")}</Text> : null}
        {until ? (
          <View style={styles.row}>
            <SupporterGlyph />
            <Text style={[typography.body, styles.strong, styles.grow, { color: colors.text }]}>{t("supporters.until", { date: until })}</Text>
          </View>
        ) : null}
        {status.data?.supporterUntil && user?.username ? <SupporterMarkSetting username={user.username} /> : null}
        {available && selected ? (
          <View style={styles.buy}>
            <View accessibilityRole="radiogroup" accessibilityLabel={t("supporters.amounts")} style={styles.amounts}>
              {buttons.map((button) => {
                const on = button.amount === selected.amount;
                return (
                  <Pressable
                    key={button.amount}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    disabled={busy}
                    onPress={() => setAmount(button.amount)}
                    style={[styles.amount, { borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accentSoft : colors.surface }]}
                  >
                    <Text style={[typography.body, styles.strong, { color: colors.text }]}>{button.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Button label={t("supporters.give", { amount: selected.label })} loading={busy} onPress={() => void give()} />
            <Text style={[typography.caption, styles.center, { color: colors.textDim }]}>{t("supporters.oneOff")}</Text>
          </View>
        ) : settled ? <Text style={[typography.body, { color: colors.textDim }]}>{t("supporters.unavailable")}</Text> : null}
        {error ? <Text accessibilityRole="alert" selectable style={{ color: colors.danger }}>{error}</Text> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { padding: spacing.xl, gap: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  amounts: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  grow: { flex: 1 },
  buy: { gap: spacing.md },
  amount: { flexGrow: 1, flexBasis: 88, minHeight: minimumTouchTarget, borderRadius: radii.md, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  strong: { fontWeight: "600" },
  center: { textAlign: "center" },
});
