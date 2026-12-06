import type { CatalogOf } from "@scripta/shared/i18n";
import type { settings as en } from "../en/settings";

export const settings: CatalogOf<typeof en> = {
  "settings.language": "Idioma",
  "settings.languageAuto": "Automático (idioma do dispositivo)",
  "settings.languageSaveFailed": "Não foi possível guardar na tua conta. Tenta novamente.",
  "settings.theme": "Tema",
  "settings.themeSystem": "Sistema",
  "settings.fontDefault": "Predefinido",
  "settings.fontThemeDefault": "Predefinido do tema · {font}",
  "settings.headings": "Títulos",
  "settings.text": "Texto",
  "settings.headingFont": "Tipo de letra dos títulos",
  "settings.textFont": "Tipo de letra do texto",
  "settings.blockedPeople": "Pessoas bloqueadas",
  "settings.blockedPeopleEmpty": "Ainda não bloqueaste ninguém",
  "settings.blockedPeopleLoadFailed": "Não foi possível carregar as pessoas bloqueadas.",
  "settings.unblock": "Desbloquear",
  "settings.unblockFailed": "Não foi possível desbloquear esta pessoa. Tenta novamente.",
};
