# Tests automatisés Ozeroute (Playwright & API)

> **English Overview:** Open-source Playwright E2E, HTTP/API, security, and performance benchmark test suite for the [Ozeroute](https://www.ozeroute.com) web platform (Page Object Model architecture, 12 automated E2E scenarios, 17 API/security checks, Docker & GitHub Actions CI). Licensed under the [MIT License](./LICENSE).

Ce dépôt regroupe les scripts de test développés pour vérifier automatiquement le site [Ozeroute](https://www.ozeroute.com) de bout en bout : recherche de trajet, sélection véhicule, popup bagages, formulaire `/booking`, pages `Excursions`, `Mise à disposition` et `Mon Trajet`, version mobile `390x844` et vérifications API/sécurité.

En local sur PC, **le navigateur (Edge ou Chromium) s'ouvre devant vous** (`headless: false`, `slowMo: 120 ms`) pour suivre chaque étape en direct sans soumettre de paiement réel sur Stripe.

---

## Commandes principales

```bash
# 1. Installer les dépendances
npm install

# 2. Tout lancer (API + Benchmark + 12 scénarios Playwright)
npm run audit:full

# 3. Lancer les 12 tests Playwright (visuel ou headless)
npm test
npm run test:headless

# 4. Ou lancer un contrôle précis en direct :
npm run test:api                  # 17 contrôles HTTP/API (4 headers, CORS, tarifs, 0 km, dates, SEO)
npm run benchmark                 # Temps de chargement réels des 5 pages principales
npm run test:nominal              # Parcours complet Gare de Lyon -> CDG -> /booking
npm run test:deeplink             # Ouverture lien direct Beauvais -> Disneyland
npm run test:shuttle              # Navette Beauvais -> Disneyland + vérification arrêt Terminal 1
npm run test:multilang            # Version anglaise (/en)
npm run test:excursions           # Page Excursions (/excursions/versailles)
npm run test:mise-a-dispo         # Mise à disposition : URL offer= modifiable + bug 11H=12H
npm run test:anomalies            # Trajet identique Orly -> Orly (0 km)
npm run test:typo                 # Validation accueil sans passager
npm run test:mytrip               # Tarif groupe + vérification réservation sur mytrip.ozeroute.com
npm run test:security             # CORS api.ozeroute.com, 4 headers mytrip/partner et Stripe Radar
npm run test:checkout-validation  # Validation à vide /booking (fautes + message anglais)
npm run test:mobile               # Vérification mobile 390x844 (Accueil -> Offres -> /booking)

# 5. Ouvrir le rapport HTML unifié (Windows, fonctionne hors-ligne)
npm run report:open
```

---

## Les 12 scénarios E2E (`config/scenarios.json`)

1. **`parcours_nominal_cdg` :** Gare de Lyon -> CDG, `Transfert privé`, modale `"Bagages Transportés"`, remplissage `/booking` et `Terminal 2E`.
2. **`parcours_acces_deeplink` :** Ouverture directe par URL `Beauvais -> Disneyland` et contrôle des offres.
3. **`parcours_navette_beauvais` :** `Navette Économique`, vérification de l'arrêt `Terminal 1`, infos passager et CGV sur `/booking`.
4. **`parcours_multilingue_en` :** Passage en anglais (`/en`) et contrôle réel des libellés anglais sur les résultats.
5. **`parcours_excursion_versailles` :** Page `/excursions/versailles`, ouverture de la modale de demande et contrôle des champs.
6. **`audit_bug_mise_a_disposition` :** Contrôle `offer=` non signé dans l'URL (`prices["3H"] = 1` -> `1,00 €` affiché sur `/booking`) + tarifs API identiques `11H=12H`.
7. **`audit_faille_metier_0km` :** Recherche `Orly -> Orly` (`0 km`) acceptée et tarifée (`31,25 €`).
8. **`audit_validation_typo_ui` :** Validation à `0` adulte sur l'accueil (`"Faut avoir au moin un adulte"`) + suivi réseau `/v1/common/promo`.
9. **`parcours_groupe_et_mytrip` :** Recherche groupe (`2 adultes, 1 enfant, 1 bébé`) + contrôle réel de `POST /v1/common/orders/exists` sur `mytrip.ozeroute.com`.
10. **`audit_securite_api_cors` :** Audit CORS sur `api.ozeroute.com`, 4 headers de sécurité (`XFO`, `CSP`, `HSTS`, `XCTO`) sur `mytrip` / `partner` et résilience si `r.stripe.com` est bloqué à `960px`.
11. **`audit_validation_checkout_booking` :** Clic sur `Payer` à vide sur `/booking` pour détecter les libellés inversés (`"Le champs nom/prénom..."`) et `"Invalid phone number"` resté en anglais.
12. **`parcours_mobile_responsive` :** Parcours mobile `390x844` (Accueil -> Offres -> `/booking`) avec contrôle de débordement horizontal.

---

## Structure du projet

- `runner.js` : moteur d'exécution Playwright qui pilote les scénarios de `config/scenarios.json`.
- `config/` : paramètres navigateur (`ozeroute.config.js`) et liste des 12 scénarios (`scenarios.json`).
- `pages/` : classes Page Object Model (`BasePage.js`, `HomePage.js`, `BookingPage.js`, `CheckoutPage.js`).
- `tests/api.test.js` : 17 tests API HTTP (disponibilité, routes SEO, CORS, 4 headers, `shuttles`, `privates`, `provision`, `0 km`, date passée, `0` adulte, erreur PHP `422`) qui génère `reports/api_results.json`.
- `benchmark.js` : mesure des temps de chargement réels (`reports/benchmark_summary.json` et `reports/rapport_console.txt`).
- `utils/` : journalisation complète dans `reports/execution.log` (`logger.js`) et génération du rapport HTML autonome unifié `reports/report.html` (`reporter.js`).

---

## Licence / License

Ce projet est distribué sous licence **MIT** — voir le fichier [LICENSE](./LICENSE).
This project is open-source and licensed under the [MIT License](./LICENSE).
