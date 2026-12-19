# Backlog – éjszakai fejlesztés

Ezt a listát az éjszakai felhős fejlesztő agent olvassa. Mindig a legfelső nyitott (`- [ ]`) tételt veszi elő, amely nincs `[BLOKKOLT]` jelöléssel. A sorrendet és a tételeket Attila bármikor átírhatja.

Jelölések:
- `[JÓVÁHAGYÁS]` – a PR nem mergelődik automatikusan, Attila hagyja jóvá (migráció, fizetés, jogosultság, törlés, éles környezeti változó).
- `[BLOKKOLT: ok]` – külső feltételre vár, az agent kihagyja.
- Kész tételnél az agent `- [x]`-re állítja, és mögé írja a PR számát és a dátumot.

## Nyitott

- [x] Meta App Review-beadás előtti ellenőrzés: az `APP_REVIEW.md` minden pontját vesd össze a kóddal (útvonalak, callbackek, jogi oldalak, engedélylista), és a hiányokat javítsd vagy listázd a PR-ban. A beadást Attila végzi. (PR #50, 2026-12-18)
- [x] A `feat/f0-alerts-restore-drill` ág állapotának tisztázása: ha a riasztások (worker-szívverés, DEAD feladatok, bizonytalan Meta-küldés) és a visszaállítási próba nincs a `main`-ben, fejezd be és hozd be. (PR #51, 2026-12-18)
- [x] Partnerimport: ügyfelek létrehozása CSV- vagy JSON-fájlból (név, `external_ref`, csatornák, jóváhagyók), hogy az 5 G2A-ügyfél betöltése egy lépés legyen. Valódi ügyféladatot nem tölt be. (PR #52, 2026-12-18)
- [x] Dokumentáció-szinkron: a ROADMAP és az OPERATIONS a valós állapotra; jelezd a PR-ban, mi avult el a growth_engine `SOCIAL_HUB_TERV.md` fájljában. (PR #53, 2026-12-19)
- [x] Kommentkezelés: válaszsablonok és hozzárendelés csapattaghoz, ha még hiányzik (SOCIAL_HUB_TERV F3). Már kész volt: PR #46, migráció 031; nem kellett új kód. (2026-12-19)
- [x] [JÓVÁHAGYÁS] Hozzáférés-igénylés utómunka (a #30 felülvizsgálatából): a jóváhagyás zárolja az igényt a meghívó kiküldése előtt (`SELECT … FOR UPDATE` vagy `PROCESSING` állapot), hogy két operátor ne küldjön két meghívót; egy közös `clientIp` segédfüggvény a `v1/handler.ts` és az `access-requests.ts` eltérő XFF-értelmezése helyett; a worker `privacy_maintenance` naplója akkor is jelenjen meg, ha csak hozzáférés-igény törlődött. (2026-12-19)
- [x] [JÓVÁHAGYÁS] A jogi oldalak „Tervezet” jelölésének levétele – csak jogi ellenőrzés után; az agent előkészíti a PR-t, Attila dönt. (PR #57, 2026-12-19; Attila mergeli a jogi ellenőrzés után)
- [ ] [JÓVÁHAGYÁS] [BLOKKOLT: 2027. áprilisi fázis] Számlázás és csomagok, a Growth Engine Stripe-kódja mint minta.
- [ ] [BLOKKOLT: LinkedIn Community Management API-hozzáférés] LinkedIn-cégoldalak.
- [ ] [BLOKKOLT: második Meta App Review] `ads_read`, hirdetési metrikák a `metrics` végpontba.

A `production` ágat az agent soha nem módosítja; élesítés csak Attila PR-jával történik.
