import { EmptyState } from "../components/EmptyState";
import { BUTTON_PRIMARY } from "../components/page/buttonClasses";
import { useT } from "../i18n";

export function OAuthRedirectPage() {
  const t = useT();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-5 text-center">
      <h1 className="sr-only">{t("shell.returnToAppTitle")}</h1>
      <div className="w-full max-w-md">
        <EmptyState
          title={t("shell.returnToAppTitle")}
          body={t("shell.returnToAppBody")}
          action={
            <a href={window.location.href} className={BUTTON_PRIMARY}>
              {t("shell.returnToApp")}
            </a>
          }
        />
      </div>
    </div>
  );
}
