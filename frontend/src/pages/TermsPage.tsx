import { Link } from "react-router-dom";
import { LegalPage, LegalSection, legalContactLink } from "../components/landing/LegalPage";
import { useT } from "../i18n";

const privacyLink = (
  <Link to="/privacy" className="font-semibold text-(--color-text) underline decoration-current underline-offset-4">
    Privacy
  </Link>
);

export function TermsPage() {
  const t = useT();
  return (
    <LegalPage
      title={t("shell.termsTitle")}
      dateTime="2026-12-05"
      date={t("shell.termsDate")}
      intro={
        <>
          <p>These terms cover your use of atmyshelf.com and the Atmyshelf apps. By creating an account or using the service, you agree to them.</p>
          <p>How we handle your data is explained on the {privacyLink} page.</p>
          <p className="text-sm">Questions? {legalContactLink}</p>
        </>
      }
    >
      <LegalSection title="Your account">
        <p>
          You need to be old enough to agree to these terms where you live. Keep your sign-in details to yourself; you're
          responsible for what happens on your account. Some features, such as sharing and connecting other accounts, need
          a verified email address.
        </p>
      </LegalSection>

      <LegalSection title="Your content">
        <p>
          What you add to Atmyshelf, such as your library, notes, cards, murals and lists, stays yours. You give us
          permission to store, process and display it as needed to run the service, including showing it to the people you
          choose to share it with. When you share something by link or publish it, anyone with the link, or anyone on
          Atmyshelf, can see it until you stop sharing.
        </p>
        <p>Only add content you have the right to use.</p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>Don't use Atmyshelf to:</p>
        <ul>
          <li>post anything illegal, hateful, harassing or sexually explicit;</li>
          <li>pretend to be someone else or mislead people about who you are;</li>
          <li>send spam or abuse share links, votes, games or bug reports;</li>
          <li>scrape the service, get around its limits, or interfere with how it runs.</li>
        </ul>
        <p>We may remove content or suspend accounts that break these rules.</p>
      </LegalSection>

      <LegalSection title="Reporting content">
        <p>
          If you see content that breaks these rules, use the Report action on a shared page or comment, or write to{" "}
          {legalContactLink}. A person reviews every report and decides whether to remove the content; nothing is removed
          automatically on the strength of a report alone.
        </p>
        <p>
          If we remove something you shared, we'll email you with the reason. If you think we got it wrong, reply to that
          email and we'll look again.
        </p>
      </LegalSection>

      <LegalSection title="Connected accounts">
        <p>
          You can connect accounts on other platforms, such as X, Instagram, Threads, TikTok or Bluesky. We use a connection
          only for what you ask, such as showing which account is linked or posting something you choose to share. You can
          disconnect at any time in Settings. Those platforms' own terms also apply to how you use them.
        </p>
      </LegalSection>

      <LegalSection title="Book information and games">
        <p>
          Book details, covers and descriptions come from public catalogues and other sources and may be incomplete or
          wrong. Games, quizzes and votes are for fun; their results aren't a statement of fact.
        </p>
      </LegalSection>

      <LegalSection title="Gifts">
        <p>
          Gifts to support Atmyshelf are voluntary. They don't buy features or content; they add a supporter mark to your
          profile. Payments are handled by Stripe or Google Play under their terms. If a gift is refunded, the supporter
          mark is removed.
        </p>
      </LegalSection>

      <LegalSection title="The service">
        <p>
          We work to keep Atmyshelf running and your data safe, but the service is provided as it is and may change, pause
          or stop. Features may be added or removed over time.
        </p>
        <p>
          To the extent the law allows, we aren't liable for indirect or consequential losses from using the service.
          Nothing in these terms limits rights you have as a consumer under the law where you live.
        </p>
      </LegalSection>

      <LegalSection title="Ending">
        <p>
          You can delete your account at any time in Settings. We may suspend or close an account that breaks these terms,
          and we'll tell you why where we can.
        </p>
      </LegalSection>

      <LegalSection title="Changes">
        <p>When these terms change, we'll update this page and the date at the top.</p>
      </LegalSection>
    </LegalPage>
  );
}
