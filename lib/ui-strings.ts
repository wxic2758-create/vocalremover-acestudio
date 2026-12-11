// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.
//
// The site's to write and extend: the starter ships it empty.

/** Every string the site's code uses, in the primary language. */
const primary = {
  skipToContent: "Skip to content",
  primaryNavigation: "Main navigation",
  faqHeading: "Frequently Asked Questions",
  songFormats: "MP3 or PCM WAV",
  songChoose: "Choose a song",
  songRead: "Reading your song",
  songModel: "Loading the separation model (about 81 MB on first use)",
  songSplit: "Separating vocals and instrumental",
  songCancel: "Cancel",
  songCancelled: "Separation cancelled. You can start again.",
  songFormatError: "Choose an MP3 or PCM WAV file.",
  songReadError: "This audio file couldn’t be read. Try a different MP3 or PCM WAV.",
  songEngineError: "The separation couldn’t finish. Try again or choose a shorter song.",
  songPlaybackError: "This track couldn’t play in the browser. You can still download the WAV.",
  vocals: "Vocals",
  instrumental: "Instrumental",
  vocalsPlay: "Play vocals",
  vocalsPause: "Pause vocals",
  instrumentalPlay: "Play instrumental",
  instrumentalPause: "Pause instrumental",
  vocalsDownload: "Download vocals WAV",
  instrumentalDownload: "Download instrumental WAV",
  analyticsConsent: "Allow optional analytics",
  authSignIn: "Sign in with Google",
  authUnavailable: "Sign-in is unavailable right now.",
  authAccount: "Account",
  authSignOut: "Sign out",
  authCancelled: "Google sign-in was cancelled.",
  authError: "Something went wrong. Please try again.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
  ar: { analyticsConsent: "السماح بالتحليلات الاختيارية", authSignIn: "تسجيل الدخول باستخدام Google", authUnavailable: "تسجيل الدخول غير متاح حاليًا.", authAccount: "الحساب", authSignOut: "تسجيل الخروج", authCancelled: "تم إلغاء تسجيل الدخول باستخدام Google.", authError: "حدث خطأ. يُرجى المحاولة مرة أخرى." },
  ca: { analyticsConsent: "Permet l’analítica opcional", authSignIn: "Inicia la sessió amb Google", authUnavailable: "Ara mateix no es pot iniciar la sessió.", authAccount: "Compte", authSignOut: "Tanca la sessió", authCancelled: "S'ha cancel·lat l'inici de sessió amb Google.", authError: "Hi ha hagut un problema. Torna-ho a provar." },
  cs: { analyticsConsent: "Povolit volitelnou analytiku", authSignIn: "Přihlásit se přes Google", authUnavailable: "Přihlášení teď není dostupné.", authAccount: "Účet", authSignOut: "Odhlásit se", authCancelled: "Přihlášení přes Google bylo zrušeno.", authError: "Něco se nepovedlo. Zkuste to znovu." },
  da: { analyticsConsent: "Tillad valgfri statistik", authSignIn: "Log ind med Google", authUnavailable: "Det er ikke muligt at logge ind lige nu.", authAccount: "Konto", authSignOut: "Log ud", authCancelled: "Login med Google blev annulleret.", authError: "Noget gik galt. Prøv igen." },
  de: { analyticsConsent: "Optionale Nutzungsanalyse erlauben", authSignIn: "Mit Google anmelden", authUnavailable: "Die Anmeldung ist derzeit nicht verfügbar.", authAccount: "Konto", authSignOut: "Abmelden", authCancelled: "Die Anmeldung mit Google wurde abgebrochen.", authError: "Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut." },
  el: { analyticsConsent: "Να επιτρέπονται τα προαιρετικά αναλυτικά στοιχεία", authSignIn: "Σύνδεση με Google", authUnavailable: "Η σύνδεση δεν είναι διαθέσιμη αυτή τη στιγμή.", authAccount: "Λογαριασμός", authSignOut: "Αποσύνδεση", authCancelled: "Η σύνδεση με Google ακυρώθηκε.", authError: "Κάτι πήγε στραβά. Δοκιμάστε ξανά." },
  "es-es": { analyticsConsent: "Permitir estadísticas opcionales", authSignIn: "Iniciar sesión con Google", authUnavailable: "El inicio de sesión no está disponible ahora.", authAccount: "Cuenta", authSignOut: "Cerrar sesión", authCancelled: "Se ha cancelado el inicio de sesión con Google.", authError: "Algo ha salido mal. Inténtalo de nuevo." },
  "es-mx": { analyticsConsent: "Permitir estadísticas opcionales", authSignIn: "Acceder con Google", authUnavailable: "No es posible acceder por ahora.", authAccount: "Cuenta", authSignOut: "Cerrar sesión", authCancelled: "Se canceló el acceso con Google.", authError: "Algo salió mal. Inténtalo de nuevo." },
  fi: { analyticsConsent: "Salli valinnainen analytiikka", authSignIn: "Kirjaudu sisään Googlella", authUnavailable: "Kirjautuminen ei ole juuri nyt käytettävissä.", authAccount: "Tili", authSignOut: "Kirjaudu ulos", authCancelled: "Google-kirjautuminen peruttiin.", authError: "Jokin meni pieleen. Yritä uudelleen." },
  "fr-fr": { analyticsConsent: "Autoriser les statistiques facultatives", authSignIn: "Se connecter avec Google", authUnavailable: "La connexion est indisponible pour le moment.", authAccount: "Compte", authSignOut: "Se déconnecter", authCancelled: "La connexion avec Google a été annulée.", authError: "Un problème est survenu. Veuillez réessayer." },
  "fr-ca": { analyticsConsent: "Autoriser les statistiques facultatives", authSignIn: "Se connecter avec Google", authUnavailable: "La connexion n'est pas disponible pour le moment.", authAccount: "Compte", authSignOut: "Se déconnecter", authCancelled: "La connexion avec Google a été annulée.", authError: "Une erreur s'est produite. Veuillez réessayer." },
  he: { analyticsConsent: "לאפשר ניתוח שימוש אופציונלי", authSignIn: "כניסה באמצעות Google", authUnavailable: "הכניסה אינה זמינה כרגע.", authAccount: "חשבון", authSignOut: "יציאה", authCancelled: "הכניסה באמצעות Google בוטלה.", authError: "משהו השתבש. נסו שוב." },
  hi: { analyticsConsent: "वैकल्पिक उपयोग विश्लेषण की अनुमति दें", authSignIn: "Google से साइन इन करें", authUnavailable: "साइन इन अभी उपलब्ध नहीं है।", authAccount: "खाता", authSignOut: "साइन आउट करें", authCancelled: "Google से साइन इन रद्द कर दिया गया।", authError: "कुछ गड़बड़ हुई। कृपया फिर कोशिश करें।" },
  hr: { analyticsConsent: "Dopusti neobaveznu analitiku", authSignIn: "Prijavite se putem Googlea", authUnavailable: "Prijava trenutačno nije dostupna.", authAccount: "Račun", authSignOut: "Odjavite se", authCancelled: "Prijava putem Googlea je otkazana.", authError: "Nešto nije u redu. Pokušajte ponovno." },
  hu: { analyticsConsent: "Opcionális használati statisztikák engedélyezése", authSignIn: "Bejelentkezés Google-fiókkal", authUnavailable: "A bejelentkezés jelenleg nem érhető el.", authAccount: "Fiók", authSignOut: "Kijelentkezés", authCancelled: "A Google-fiókkal való bejelentkezés megszakadt.", authError: "Hiba történt. Próbálja újra." },
  id: { analyticsConsent: "Izinkan analitik opsional", authSignIn: "Masuk dengan Google", authUnavailable: "Saat ini tidak dapat masuk.", authAccount: "Akun", authSignOut: "Keluar", authCancelled: "Masuk dengan Google dibatalkan.", authError: "Terjadi kesalahan. Coba lagi." },
  it: { analyticsConsent: "Consenti le statistiche facoltative", authSignIn: "Accedi con Google", authUnavailable: "L'accesso non è disponibile al momento.", authAccount: "Account", authSignOut: "Esci", authCancelled: "L'accesso con Google è stato annullato.", authError: "Si è verificato un problema. Riprova." },
  ja: { analyticsConsent: "任意の利用状況分析を許可する", authSignIn: "Google でログイン", authUnavailable: "現在ログインできません。", authAccount: "アカウント", authSignOut: "ログアウト", authCancelled: "Google でのログインがキャンセルされました。", authError: "問題が発生しました。もう一度お試しください。" },
  ko: { analyticsConsent: "선택적 사용 분석 허용", authSignIn: "Google로 로그인", authUnavailable: "지금은 로그인할 수 없습니다.", authAccount: "계정", authSignOut: "로그아웃", authCancelled: "Google 로그인이 취소되었습니다.", authError: "문제가 발생했습니다. 다시 시도해 주세요." },
  ms: { analyticsConsent: "Benarkan analitik pilihan", authSignIn: "Log masuk dengan Google", authUnavailable: "Log masuk tidak tersedia buat masa ini.", authAccount: "Akaun", authSignOut: "Log keluar", authCancelled: "Log masuk dengan Google telah dibatalkan.", authError: "Ada masalah. Sila cuba lagi." },
  nl: { analyticsConsent: "Optionele gebruiksanalyse toestaan", authSignIn: "Inloggen met Google", authUnavailable: "Inloggen is momenteel niet beschikbaar.", authAccount: "Account", authSignOut: "Uitloggen", authCancelled: "Inloggen met Google is geannuleerd.", authError: "Er is iets misgegaan. Probeer het opnieuw." },
  no: { analyticsConsent: "Tillat valgfri bruksstatistikk", authSignIn: "Logg inn med Google", authUnavailable: "Innlogging er ikke tilgjengelig akkurat nå.", authAccount: "Konto", authSignOut: "Logg ut", authCancelled: "Innlogging med Google ble avbrutt.", authError: "Noe gikk galt. Prøv igjen." },
  pl: { analyticsConsent: "Zezwalaj na opcjonalne statystyki", authSignIn: "Zaloguj się przez Google", authUnavailable: "Logowanie jest teraz niedostępne.", authAccount: "Konto", authSignOut: "Wyloguj się", authCancelled: "Logowanie przez Google zostało anulowane.", authError: "Coś poszło nie tak. Spróbuj ponownie." },
  "pt-br": { analyticsConsent: "Permitir estatísticas opcionais", authSignIn: "Entrar com o Google", authUnavailable: "Não é possível entrar no momento.", authAccount: "Conta", authSignOut: "Sair", authCancelled: "O login com o Google foi cancelado.", authError: "Algo deu errado. Tente novamente." },
  "pt-pt": { analyticsConsent: "Permitir estatísticas opcionais", authSignIn: "Iniciar sessão com o Google", authUnavailable: "O início de sessão não está disponível neste momento.", authAccount: "Conta", authSignOut: "Terminar sessão", authCancelled: "O início de sessão com o Google foi cancelado.", authError: "Ocorreu um problema. Tente novamente." },
  ro: { analyticsConsent: "Permite statisticile opționale", authSignIn: "Conectează-te cu Google", authUnavailable: "Conectarea nu este disponibilă momentan.", authAccount: "Cont", authSignOut: "Deconectează-te", authCancelled: "Conectarea cu Google a fost anulată.", authError: "A apărut o problemă. Încearcă din nou." },
  ru: { analyticsConsent: "Разрешить необязательную аналитику", authSignIn: "Войти через Google", authUnavailable: "Сейчас вход недоступен.", authAccount: "Аккаунт", authSignOut: "Выйти", authCancelled: "Вход через Google отменён.", authError: "Что-то пошло не так. Попробуйте ещё раз." },
  sk: { analyticsConsent: "Povoliť voliteľnú analytiku", authSignIn: "Prihlásiť sa cez Google", authUnavailable: "Prihlásenie teraz nie je dostupné.", authAccount: "Účet", authSignOut: "Odhlásiť sa", authCancelled: "Prihlásenie cez Google bolo zrušené.", authError: "Niečo sa pokazilo. Skúste to znova." },
  sv: { analyticsConsent: "Tillåt valfri användningsstatistik", authSignIn: "Logga in med Google", authUnavailable: "Inloggning är inte tillgänglig just nu.", authAccount: "Konto", authSignOut: "Logga ut", authCancelled: "Inloggningen med Google avbröts.", authError: "Något gick fel. Försök igen." },
  th: { analyticsConsent: "อนุญาตให้วิเคราะห์การใช้งานเพิ่มเติม", authSignIn: "ลงชื่อเข้าใช้ด้วย Google", authUnavailable: "ขณะนี้ไม่สามารถลงชื่อเข้าใช้ได้", authAccount: "บัญชี", authSignOut: "ออกจากระบบ", authCancelled: "ยกเลิกการลงชื่อเข้าใช้ด้วย Google แล้ว", authError: "เกิดข้อผิดพลาด โปรดลองอีกครั้ง" },
  tr: { analyticsConsent: "İsteğe bağlı kullanım analizine izin ver", authSignIn: "Google ile oturum aç", authUnavailable: "Oturum açma şu anda kullanılamıyor.", authAccount: "Hesap", authSignOut: "Oturumu kapat", authCancelled: "Google ile oturum açma iptal edildi.", authError: "Bir sorun oluştu. Lütfen tekrar deneyin." },
  uk: { analyticsConsent: "Дозволити необов’язкову аналітику", authSignIn: "Увійти через Google", authUnavailable: "Зараз увійти неможливо.", authAccount: "Обліковий запис", authSignOut: "Вийти", authCancelled: "Вхід через Google скасовано.", authError: "Сталася помилка. Спробуйте ще раз." },
  vi: { analyticsConsent: "Cho phép phân tích mức sử dụng tùy chọn", authSignIn: "Đăng nhập bằng Google", authUnavailable: "Hiện không thể đăng nhập.", authAccount: "Tài khoản", authSignOut: "Đăng xuất", authCancelled: "Đã hủy đăng nhập bằng Google.", authError: "Đã xảy ra lỗi. Vui lòng thử lại." },
  "zh-cn": { analyticsConsent: "允许可选的使用情况分析", authSignIn: "使用 Google 登录", authUnavailable: "暂时无法登录。", authAccount: "账号", authSignOut: "退出登录", authCancelled: "已取消 Google 登录。", authError: "出了点问题，请重试。" },
  "zh-tw": { analyticsConsent: "允許選用的使用情況分析", authSignIn: "使用 Google 登入", authUnavailable: "目前無法登入。", authAccount: "帳號", authSignOut: "登出", authCancelled: "已取消 Google 登入。", authError: "發生問題，請再試一次。" },
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}

export function preferredUiLocale(languages: readonly string[]) {
  const defaults: Record<string, string> = { es: "es-es", fr: "fr-fr", pt: "pt-pt", zh: "zh-cn", nb: "no", nn: "no" };
  for (const language of languages) {
    const code = language.toLowerCase();
    if (Object.hasOwn(translations, code)) return code;
    const base = code.split("-")[0];
    if (base === "en" || Object.hasOwn(translations, base)) return base;
    if (/^zh-(hant|hk|mo|tw)/.test(code)) return "zh-tw";
    if (defaults[base]) return defaults[base];
  }
  return "en";
}
