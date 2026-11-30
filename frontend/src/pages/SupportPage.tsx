import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_SUPPORT_AMOUNT, formatEuros, SUPPORT_AMOUNTS, type SupportAmount, type SupporterStatus } from "@scripta/shared/supporters";
import { ApiError } from "../api/client";
import { BEFORE_KEY, fetchSupporterStatus, startSupporterCheckout, SUPPORTER_STATUS_KEY } from "../api/supporters";
import { Page } from "../components/page/Page";
import { BUTTON_PRIMARY } from "../components/page/buttonClasses";
import { PANEL } from "../components/page/surfaceClasses";
import { SupporterGlyph } from "../components/SupporterGlyph";
import { SupporterMarkSetting } from "../components/readerCard/SupporterMarkSetting";
import { useToast } from "../components/Toaster";
import { useAuth } from "../auth/AuthContext";
import { area } from "../lib/areas";
import { useLocale, useT } from "../i18n";
import { intlLocale } from "@scripta/shared/i18n";

const WAIT_MS = 30_000;
const POLL_MS = 3_000;

function storedBefore(): string | null {
  try {
    return sessionStorage.getItem(BEFORE_KEY);
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

function unchanged(before: string | null, status: SupporterStatus | undefined): boolean {
  return before !== null && status !== undefined && before === (status.supporterUntil ?? "none");
}

export function SupportPage() {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const { session } = useAuth();
  const [params] = useSearchParams();
  const username = session?.user.username;
  const paid = params.get("paid") === "1";
  const [amount, setAmount] = useState<SupportAmount>(DEFAULT_SUPPORT_AMOUNT);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [before] = useState(storedBefore);
  const { data: status } = useQuery({
    queryKey: SUPPORTER_STATUS_KEY,
    queryFn: fetchSupporterStatus,
    refetchInterval: (query) => (paid && !expired && unchanged(before, query.state.data) ? POLL_MS : false)
  });

  useEffect(() => {
    if (!paid) return;
    const timer = setTimeout(() => setExpired(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [paid]);

  const waiting = paid && !expired && unchanged(before, status);

  const give = async () => {
    setBusy(true);
    try {
      await startSupporterCheckout(amount, status?.supporterUntil ?? null);
    } catch (error) {
      toast({ message: error instanceof ApiError ? error.message : t("supporters.checkoutFailed"), kind: "error" });
      setBusy(false);
    }
  };

  const until = status?.supporterUntil
    ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long" }).format(new Date(status.supporterUntil))
    : null;

  return (
    <Page title={t("supporters.title")} tabs={area("settings").tabs} sideTabs width="narrow">
      <div className={`${PANEL} space-y-4 p-5`}>
        <p className="text-base">{t("supporters.body")}</p>
        <p className="text-sm text-(--color-text-dim)">{t("supporters.note")}</p>
        {waiting ? <p role="status" className="text-sm font-semibold">{t("supporters.received")}</p> : null}
        {until ? (
          <p className="flex items-center gap-2 text-sm font-semibold">
            <SupporterGlyph />
            {t("supporters.until", { date: until })}
          </p>
        ) : null}
        {status?.supporterUntil && username ? <SupporterMarkSetting username={username} /> : null}
        {status?.stripe ? (
          <div className="space-y-3">
            <div role="radiogroup" aria-label={t("supporters.amounts")} className="grid grid-cols-3 gap-2">
              {SUPPORT_AMOUNTS.map((cents) => (
                <button
                  key={cents}
                  type="button"
                  role="radio"
                  aria-checked={amount === cents}
                  onClick={() => setAmount(cents)}
                  className={`min-h-11 rounded-lg border-2 text-sm font-semibold ${amount === cents ? "border-(--color-accent) bg-(--color-accent-soft)" : "border-(--color-border) bg-(--color-surface) hover:bg-(--color-surface-hover)"}`}
                >
                  {formatEuros(cents, locale)}
                </button>
              ))}
            </div>
            <button type="button" className={`${BUTTON_PRIMARY} w-full`} disabled={busy} onClick={() => void give()}>
              {t("supporters.give", { amount: formatEuros(amount, locale) })}
            </button>
            <p className="text-center text-xs text-(--color-text-dim)">{t("supporters.oneOff")}</p>
          </div>
        ) : status ? (
          <p className="text-sm text-(--color-text-dim)">{t("supporters.unavailable")}</p>
        ) : null}
      </div>
    </Page>
  );
}
