import { LegalPage, LegalSection, legalContactLink } from "../components/landing/LegalPage";
import { useT } from "../i18n";

export function PrivacyPage() {
  const t = useT();
  return (
    <LegalPage
      title={t("shell.privacyTitle")}
      dateTime="2026-12-05"
      date={t("shell.privacyDate")}
      intro={
        <>
          <p>Join the launch list and we’ll use your email to confirm your place and tell you when Atmyshelf opens. You can ask us to remove it at any time.</p>
          <p>Your library stays private until you choose to share it.</p>
          <p>We don’t sell your data, show ads, or use analytics or tracking cookies.</p>
          <p className="text-sm">Questions or requests? {legalContactLink}</p>
        </>
      }
    >
      <LegalSection title="Sharing">
        <p>
          Your content stays private unless you choose to publish or share it. Anyone with an active share link
          can view the shared content without an account. You can stop sharing at any time; revoked links stop working.
        </p>
        <p>
          When you post to Instagram or TikTok from Atmyshelf, the image or video is stored for about a day at an unguessable link so the platform can fetch it, then deleted.
        </p>
      </LegalSection>

      <LegalSection title="Browser storage">
        <p>
          We don't use cookies. The website keeps your sign-in session in your browser's storage: for the current tab
          only, or, if you choose "Remember me", until you log out or the session expires. It also keeps a few
          preferences, cached image links, and a random code for interactions without an account. Clearing this site's
          data removes them.
        </p>
      </LegalSection>

      <LegalSection title="Gifts">
        <p>
          If you give to support Atmyshelf, the payment is handled by Stripe on the website or by Google Play on
          Android. We never see or store your card details. We keep only that a gift happened, its amount, its
          date and the payment's reference number, and we use that to show your supporter mark and to undo it if
          the payment is refunded.
        </p>
      </LegalSection>

      <LegalSection title="Bug reports and ideas">
        <p>
          When you send a bug report or an idea, we keep your message, any screenshot you attach, your username and email, and
          your app version and device type, to fix the problem and reply to you. Screenshots are stored privately and
          only we can see them. Reports are deleted with your account. We also get each report by email, and that copy isn't deleted with your account.
        </p>
      </LegalSection>

      <LegalSection title="Reports and blocks">
        <p>
          When you report content, we keep your account, or the email you type if you aren't signed in, your optional note,
          and a keyed hash of your account or IP address. The hash is used only to stop duplicate reports and is erased when
          the report is resolved. If you delete your account, the link between a report and your account is dropped, but
          the report stays. Only the admin can see reports.
        </p>
        <p>
          We keep a report until the admin resolves it, and afterwards as the takedown record: the reported owner's
          username, the reported content's title (for a comment, its full text), your email, the reason, your note and the
          admin's decision stay with it, even if the reported account is later deleted.
        </p>
        <p>
          If you block someone, we store who you blocked until you unblock them or delete your account. They aren't told.
        </p>
      </LegalSection>

      <LegalSection title="Retention and deletion">
        <p>
          We keep your data while your account exists. Deleting your account in Settings removes it and its linked
          content straight away, except for the report records described under "Reports and blocks". Your contributions to other people's public content may remain in anonymous totals.
          Imported files are deleted once their content has been extracted. Our hosting provider keeps server logs
          for a limited period. Launch-list addresses are kept until you ask us to remove them.
        </p>
      </LegalSection>

      <LegalSection title="Your choices and rights">
        <ul>
          <li>Edit or remove the content you add in the app at any time.</li>
          <li>Manage your account, connections and sharing, or delete your account, in Settings.</li>
          <li>To get a copy of your data or correct it, write to {legalContactLink}.</li>
          <li>
            If you're in the EU or UK, you can also complain to your local data protection authority.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="About Atmyshelf">
        <p>
          Atmyshelf runs atmyshelf.com and its apps, and is responsible for the personal data described here. For
          questions or requests, write to {legalContactLink}.
        </p>
        <p>
          We keep account details, content and uploads, optional connected-account credentials, interactions,
          and technical logs, including IP addresses, to provide and secure the service. Passwords are hashed;
          connected-account credentials are encrypted. Optional sign-in services provide your email, basic profile
          and account identifier.
        </p>
        <p>
          Hosting, traffic-security and email-delivery partners process the information needed to operate Atmyshelf.
          Platforms you choose to sign in with or connect process information needed for those actions. Book lookup
          services receive book details only; external image hosts can see your IP address. Providers may process
          data outside your country, including in the United States.
        </p>
        <p>
          We use your information to provide the service, send essential emails and protect accounts. Where EU or
          UK law applies, we rely on our contract with you and our legitimate interest in keeping the service secure.
        </p>
        <p>When the service changes in a way that affects your data, we'll update this page and the date at the top.</p>
      </LegalSection>
    </LegalPage>
  );
}
