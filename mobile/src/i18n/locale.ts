import { createLocaleStore } from "@scripta/shared/i18n";

export const { getLocalePreference, setLocalePreference, setDeviceLocaleTags, subscribeLocale, getLocale } = createLocaleStore();
