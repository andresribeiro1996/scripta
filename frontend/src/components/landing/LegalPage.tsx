import type { ReactNode } from "react";
import { useT } from "../../i18n";
import { Disclosure } from "../Disclosure";
import { LandingFooter } from "./LandingFooter";
import { LandingNav } from "./LandingNav";
import { container } from "./ui";

export const LEGAL_CONTACT = "privacy@atmyshelf.com";

export const legalContactLink = (
  <a href={`mailto:${LEGAL_CONTACT}`} className="font-semibold text-(--color-text) underline decoration-current underline-offset-4">
    {LEGAL_CONTACT}
  </a>
);

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return <Disclosure page title={title}>{children}</Disclosure>;
}

export function LegalPage({ title, dateTime, date, intro, children }: { title: string; dateTime: string; date: string; intro: ReactNode; children: ReactNode }) {
  const t = useT();
  const [updatedBefore, updatedAfter] = t("shell.privacyUpdated").split("{date}");
  return (
    <div className="flex min-h-svh flex-col bg-(--color-bg) font-sans text-(--color-text) [&_:focus-visible]:outline-(--color-text)!">
      <LandingNav />
      <main className={`${container} w-full flex-1 py-8 sm:py-12`}>
        <article className="mx-auto max-w-xl">
          <h1 className="font-sans text-4xl leading-tight font-light tracking-tight sm:text-5xl">{title}</h1>
          <p className="mt-3 text-xs text-(--color-text-dim)">{updatedBefore}<time dateTime={dateTime}>{date}</time>{updatedAfter}</p>
          <div className="mt-6 space-y-4 text-pretty text-base leading-relaxed text-(--color-text-dim)">{intro}</div>
          <div className="mt-8 border-t border-(--color-border)">{children}</div>
        </article>
      </main>
      <LandingFooter />
    </div>
  );
}
