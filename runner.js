// Script principal d'exécution des tests E2E Playwright sur Ozeroute

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const config = require('./config/ozeroute.config');
const scenarios = require('./config/scenarios.json');
const Logger = require('./utils/logger');
const Reporter = require('./utils/reporter');

const HomePage = require('./pages/HomePage');
const BookingPage = require('./pages/BookingPage');
const CheckoutPage = require('./pages/CheckoutPage');

async function launchBrowser() {
  const baseOpts = {
    headless: config.browser.headless,
    slowMo: config.browser.slowMo
  };
  // Essaie le navigateur configuré (msedge/chrome), sinon bascule sur Chromium par défaut
  for (const ch of [config.browser.channel, 'chrome', undefined]) {
    try {
      return await chromium.launch(ch ? { ...baseOpts, channel: ch } : baseOpts);
    } catch (e) {}
  }
  return await chromium.launch(baseOpts);
}

async function runSuite() {
  const args = process.argv.slice(2);
  const scenarioFilter = args.find(a => a.startsWith('--scenario='))?.split('=')[1] || null;

  const logFilePath = path.join(
    __dirname,
    'reports',
    scenarioFilter ? 'scenario_execution.log' : 'execution.log'
  );
  const masterLogger = new Logger({ logFilePath, append: false });
  const reporter = new Reporter();
  const suiteStartTime = Date.now();

  console.log('\n----------------------------------------------------------------------');
  console.log('   OZEROUTE — TESTS E2E PLAYWRIGHT & AUDIT TECHNIQUE / SÉCURITÉ       ');
  console.log(`   Mode visuel : ${config.browser.headless ? 'Headless (Arrière-plan)' : 'Headed (Navigateur visible en direct)'}`);
  console.log('----------------------------------------------------------------------\n');
  masterLogger.info(`Lancement suite E2E (${config.browser.headless ? 'Headless' : 'Headed'})`);

  const screenshotsDir = path.join(__dirname, 'screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const browser = await launchBrowser();

  const activeScenarios = scenarios.filter(s => {
    if (!s.enabled) return false;
    if (scenarioFilter) return s.id === scenarioFilter || s.type === scenarioFilter;
    return true;
  });

  const results = [];

  for (const scenario of activeScenarios) {
    const start = Date.now();
    const scenarioLogger = new Logger({ logFilePath, append: true });
    console.log('----------------------------------------------------------------------');
    scenarioLogger.info(`Lancement [${scenario.id}] : ${scenario.title}`);
    console.log('----------------------------------------------------------------------');

    const viewportSize = config.viewports[scenario.viewport] || config.viewports.desktop;
    const context = await browser.newContext({
      viewport: viewportSize,
      locale: scenario.locale === 'en' ? 'en-GB' : 'fr-FR',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
    });

    await context.addCookies(config.axeptioCookies);

    const networkAnomalies = [];
    const consoleErrors = [];
    let madPrivateApiResponse = null;

    if (scenario.input && scenario.input.blockStripeRadar) {
      await context.route(config.networkRules.stripeRadarPattern, route => {
        scenarioLogger.log('TIERS / BLOCAGE', 'Requête Stripe Radar bloquée (simulation Adblocker)', route.request().url());
        route.abort('blockedbyclient');
      });
    }

    const page = await context.newPage();

    page.on('response', async response => {
      const url = response.url();
      const status = response.status();
      if (url.includes('/v1/common/promo') && !url.includes('/list') && status === 404) {
        networkAnomalies.push({ url, status });
        scenarioLogger.log('RÉSEAU / 404', `Appel API en 404 détecté`, url);
      }
      if (scenario.type === 'anomaly_mise_a_dispo' && url.includes('/v1/common/privates')) {
        try {
          const json = await response.json();
          const equal11h12h = Array.isArray(json.provision)
            ? json.provision
              .filter(o => o.prices && o.prices['11H'] !== undefined && o.prices['11H'] === o.prices['12H'])
              .map(o => `${o.vehicle?.type || o.vehicle?.name || 'Véhicule'} (${o.prices['11H']}€=${o.prices['12H']}€)`)
            : [];
          madPrivateApiResponse = {
            status,
            equal11h12h
          };
        } catch (e) {}
      }
    });

    page.on('console', msg => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    const homePage = new HomePage(page, scenarioLogger);
    const bookingPage = new BookingPage(page, scenarioLogger);
    const checkoutPage = new CheckoutPage(page, scenarioLogger);

    let status = 'PASS';
    let anomalyDetected = false;
    let anomalyDetails = null;
    const screenshots = [];

    try {
      switch (scenario.type) {
        case 'e2e_nominal': {
          await homePage.navigate('/');
          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.fillDateAndTime(scenario.input.daysAhead || 4, scenario.input.time || '14:00');
          const pax = scenario.input.passengers || { adults: 2, children: 0, babies: 0 };
          await homePage.selectPassengers(pax.adults, pax.children, pax.babies);
          await homePage.submitSearch();

          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Les offres de véhicules ne se sont pas chargées');

          await bookingPage.switchTab(scenario.input.vehicleTab || 'private');
          const reachedCheckout = await bookingPage.selectFirstAvailableVehicle();
          if (!reachedCheckout) throw new Error('Impossible d\'atteindre la page /booking');

          const isCheckout = await checkoutPage.isCheckoutReached();
          if (!isCheckout) throw new Error('Formulaire /booking incomplet');

          await checkoutPage.fillPassengerDetails(scenario.input.client);

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await checkoutPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'deeplink_flow': {
          const pax = scenario.input.passengers || { adults: 2, children: 0, babies: 0 };
          const deepLink = bookingPage.buildDeepLinkUrl(
            scenario.input.preset || 'bva_disneyland',
            scenario.input.daysAhead || 4,
            pax.adults
          );
          await bookingPage.navigate(deepLink);
          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Aucune offre chargée sur le Deep Link');

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await bookingPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'shuttle_checkout_flow': {
          await homePage.navigate('/');
          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.fillDateAndTime(scenario.input.daysAhead || 4, scenario.input.time || '12:00');
          const pax = scenario.input.passengers || { adults: 2, children: 0, babies: 0 };
          await homePage.selectPassengers(pax.adults, pax.children, pax.babies);
          await homePage.submitSearch();

          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Aucune navette trouvée sur Beauvais -> Disneyland');

          await bookingPage.switchTab(scenario.input.vehicleTab || 'shuttle');
          const reachedCheckout = await bookingPage.selectFirstAvailableVehicle();
          if (!reachedCheckout) throw new Error('La sélection de la navette n\'a pas ouvert /booking');

          const isCheckout = await checkoutPage.isCheckoutReached();
          if (!isCheckout) throw new Error('Page /booking non atteinte');
          const fillRes = await checkoutPage.fillPassengerDetails(scenario.input.client);
          if (!fillRes.terminalVerified) {
            throw new Error('Arrêt Terminal 1 non vérifié sur /booking');
          }

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await checkoutPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'multilang_flow': {
          await homePage.navigate('/');
          await homePage.switchLanguageToEnglish();
          const currentUrl = page.url();
          const expectedPath = scenario.expected.urlContains || '/en';
          if (!currentUrl.includes(expectedPath)) {
            throw new Error(`La version anglaise n'est pas active (URL: ${currentUrl})`);
          }
          scenarioLogger.pass(`Version anglaise active (${currentUrl})`);

          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.fillDateAndTime(scenario.input.daysAhead || 4, scenario.input.time || '12:00');
          const pax = scenario.input.passengers || { adults: 2, children: 0, babies: 0 };
          await homePage.selectPassengers(pax.adults, pax.children, pax.babies);
          await homePage.submitSearch();

          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Offres non chargées sur la version anglaise');

          const enCheck = await bookingPage.verifyEnglishOffers();
          if (!enCheck.hasEnglishLabels) {
            throw new Error('Aucun libellé anglais détecté sur la page des offres');
          }
          scenarioLogger.pass(`Libellés anglais vérifiés : ${enCheck.matched.join(', ')}`);

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await bookingPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'excursion_flow': {
          const slug = scenario.input.excursionSlug || 'versailles';
          await homePage.navigate(`/excursions/${slug}`);
          const reserveBtn = page.locator('button:has-text("Réserver cette excursion")').first();
          await reserveBtn.waitFor({ state: 'visible', timeout: 8000 });
          await reserveBtn.scrollIntoViewIfNeeded();
          await homePage.showStep('Clic sur "Réserver cette excursion" (Château de Versailles)', reserveBtn);
          await reserveBtn.click();
          await page.waitForTimeout(1400);

          const excDialog = page.locator('[role="dialog"], .MuiModal-root').filter({ hasText: /Demander cette excursion/i }).first();
          await excDialog.waitFor({ state: 'visible', timeout: 6000 });

          const textInputs = excDialog.locator('input[type="text"]');
          if (await textInputs.count() >= 1) {
            await homePage.showStep(`Saisie Nom : ${scenario.input.client.fullName}`, textInputs.nth(0));
            await textInputs.nth(0).fill(scenario.input.client.fullName);
          }
          const emailInput = excDialog.locator('input[type="email"]').first();
          if (await emailInput.count() > 0) {
            await homePage.showStep(`Saisie Email : ${scenario.input.client.email}`, emailInput);
            await emailInput.fill(scenario.input.client.email);
          }
          const telInput = excDialog.locator('input[type="tel"]').first();
          if (await telInput.count() > 0) {
            const digits = (scenario.input.client.phone || '+33612345678').replace(/\D/g, '').replace(/^33/, '').replace(/^0/, '');
            await homePage.showStep(`Saisie Téléphone WhatsApp : ${scenario.input.client.phone}`, telInput);
            await telInput.click();
            await page.keyboard.press('End');
            await telInput.pressSequentially(digits, { delay: 15 });
          }
          const pickupInput = excDialog.getByLabel(/Adresse de prise en charge/i);
          if (await pickupInput.count() > 0) {
            await homePage.showStep('Saisie Adresse de prise en charge', pickupInput);
            await pickupInput.fill(scenario.input.client.pickupAddress || 'Hôtel Pullman Paris Tour Eiffel');
          }
          const consentCb = excDialog.locator('input[type="checkbox"]').first();
          let hiddenAppearance = false;
          if (await consentCb.count() > 0) {
            if (!(await consentCb.isChecked().catch(() => false))) {
              await consentCb.click({ force: true });
            }
            hiddenAppearance = await consentCb.evaluate(el => getComputedStyle(el).appearance === 'none').catch(() => false);
          }

          const enteredName = await textInputs.nth(0).inputValue();
          const enteredEmail = await emailInput.inputValue();
          if (!enteredName || !enteredEmail) {
            throw new Error('Les champs Nom ou Email de la modale Excursion ne sont pas remplis');
          }

          const dialogPriceMatch = (await excDialog.innerText()).match(/\d+\s*€/);
          const displayedPrice = dialogPriceMatch ? dialogPriceMatch[0] : 'tarif affiché';
          await page.waitForTimeout(500);
          scenarioLogger.pass(`Formulaire excursion vérifié (${displayedPrice}${hiddenAppearance ? ' — note CSS: checkbox appearance:none' : ''})`);

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await homePage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'anomaly_mise_a_dispo': {
          await homePage.navigate('/mise-a-disposition');
          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.fillDateAndTime(scenario.input.daysAhead || 5, scenario.input.time || '14:00');
          const pax = scenario.input.passengers || { adults: 1, children: 0, babies: 0 };
          await homePage.selectPassengers(pax.adults, pax.children, pax.babies);
          await homePage.submitSearch();

          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Offres Mise à disposition non chargées');

          const reachedCheckout = await bookingPage.selectFirstAvailableVehicle();
          if (!reachedCheckout) throw new Error('Impossible d\'atteindre /booking depuis Mise à disposition');

          const currentUrl = new URL(page.url());
          const offerBase64 = currentUrl.searchParams.get('offer');
          let original3H = null;
          let url11H = null;
          let url12H = null;

          if (offerBase64) {
            const offerObj = JSON.parse(Buffer.from(offerBase64, 'base64').toString('utf8'));
            if (offerObj.prices) {
              original3H = offerObj.prices['3H'];
              url11H = offerObj.prices['11H'];
              url12H = offerObj.prices['12H'];
              offerObj.prices['3H'] = 1;
            }
            if (offerObj.price && offerObj.price.total) {
              offerObj.price.total.value = 1;
            }
            const tamperedBase64 = Buffer.from(JSON.stringify(offerObj)).toString('base64');
            currentUrl.searchParams.set('offer', tamperedBase64);

            await homePage.showStep('Test : Modification du prix dans l\'URL (offer= en base64) -> 1,00 €');
            await page.goto(currentUrl.toString(), { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(3000);
          } else {
            scenarioLogger.info('Paramètre URL offer= absent sur /booking (test de modification client non applicable)');
          }

          await checkoutPage.fillPassengerDetails(scenario.input.client);

          const displayedAfterTamper = await checkoutPage.getDisplayedTotalPrice();
          const tamperConfirmed = /1[,.]00\s*€/.test(displayedAfterTamper || '');
          const equalVehicles = (madPrivateApiResponse && madPrivateApiResponse.equal11h12h) || [];
          const has11h12hBug = equalVehicles.length > 0 || (url11H !== null && url11H === url12H);

          const findings = [];
          if (tamperConfirmed) {
            findings.push(`1) Sur /booking, le paramètre URL 'offer=' contient le prix en Base64 sans vérification : en changeant prices["3H"]=${original3H} à 1, la page affiche "${displayedAfterTamper}".`);
          }
          if (has11h12hBug) {
            findings.push(`2) Dans la réponse API /v1/common/privates, 11H et 12H ont le même tarif sur ${equalVehicles.length || 1} véhicule(s) : ${equalVehicles.length > 0 ? equalVehicles.join(', ') : `${url11H}€=${url12H}€`}.`);
          }

          if (findings.length > 0) {
            anomalyDetected = true;
            anomalyDetails = findings.join(' ');
            scenarioLogger.log('BUG P1', anomalyDetails);
          } else {
            scenarioLogger.pass(`Aucune anomalie tarifaire Mise à disposition détectée (prix affiché=${displayedAfterTamper || 'N/A'}, anomalyDetected=false)`);
          }

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await checkoutPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'anomaly_0km': {
          await homePage.navigate('/');
          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.fillDateAndTime(scenario.input.daysAhead || 4, scenario.input.time || '14:00');
          const pax = scenario.input.passengers || { adults: 1, children: 0, babies: 0 };
          await homePage.selectPassengers(pax.adults, pax.children, pax.babies);
          await homePage.submitSearch();

          const offersLoaded = await bookingPage.waitForVehicles();
          if (offersLoaded) {
            const priceCheck = await bookingPage.inspectDisplayedPricesAndDistance();
            if (priceCheck.has3125 || priceCheck.prices.length > 0) {
              anomalyDetected = true;
              anomalyDetails = `Même adresse départ et arrivée (Orly -> Orly, 0 km) acceptée sans erreur et facturée ${priceCheck.prices[0] || '31,25 €'}.`;
              scenarioLogger.log('BUG P1', anomalyDetails);
            }
          } else {
            scenarioLogger.pass('Trajet identique Orly -> Orly (0 km) correctement bloqué (aucune offre générée)');
          }

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await bookingPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'anomaly_ui_typo': {
          await homePage.navigate('/');
          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.submitSearch();
          await page.waitForTimeout(1000);

          const errors = await homePage.checkRequiredFieldErrors();
          const hasTypo = errors.some(e => e.includes('au moin un adulte'));

          if (hasTypo) {
            anomalyDetected = true;
            const promoNote = networkAnomalies.length > 0
              ? ` + ${networkAnomalies.length} appel(s) 404 sur /v1/common/promo`
              : '';
            anomalyDetails = `Message de validation avec faute d'orthographe sur le champ passagers : "Faut avoir au moin un adulte" (manque le 's' à moins)${promoNote}.`;
            scenarioLogger.log('BUG P3', anomalyDetails);
          }

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await homePage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'group_and_mytrip_flow': {
          await homePage.navigate('/');
          await homePage.fillDeparture(scenario.input.departure);
          await homePage.fillDestination(scenario.input.destination);
          await homePage.fillDateAndTime(scenario.input.daysAhead || 5, scenario.input.time || '12:00');
          const pax = scenario.input.passengers || { adults: 2, children: 1, babies: 1 };
          await homePage.selectPassengers(pax.adults, pax.children, pax.babies);
          await homePage.submitSearch();

          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Offres groupe non chargées');

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await bookingPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }

          // Vérification de la web-app Mon Trajet (mytrip.ozeroute.com)
          await homePage.navigate(config.myTripUrl);
          const mtInput = page.locator('input').first();
          await mtInput.waitFor({ state: 'visible', timeout: 8000 });
          const orderCode = scenario.input.testOrderCode || 'OZR-2026-TEST';
          await homePage.showStep(`Test recherche réservation sur Mon Trajet : ${orderCode}`, mtInput);
          await mtInput.fill(orderCode);

          const findBtn = page.locator('button:has-text("Find my reservation"), button:has-text("Rechercher")').first();
          const [existsRes] = await Promise.all([
            page.waitForResponse(r => r.url().includes('/orders/exists'), { timeout: 10000 }).catch(() => null),
            findBtn.click()
          ]);

          if (!existsRes || existsRes.status() !== 200) {
            throw new Error(`Endpoint /orders/exists injoignable ou en erreur (${existsRes ? existsRes.status() : 'timeout'})`);
          }
          const existsJson = await existsRes.json();
          if (existsJson.exist !== false) {
            throw new Error(`Réponse inattendue de /orders/exists pour ${orderCode}: ${JSON.stringify(existsJson)}`);
          }

          await page.waitForTimeout(1000);
          const mtBodyText = await page.evaluate(() => document.body.innerText || '');
          if (!/couldn.?t find that reservation|introuvable|aucune réservation/i.test(mtBodyText)) {
            throw new Error('Message d\'absence de réservation non affiché sur Mon Trajet');
          }
          scenarioLogger.pass(`Mon Trajet vérifié : API /orders/exists -> { exist: false } et message client affiché`);

          if (scenario.expected.secondScreenshot) {
            const secondPath = path.join(screenshotsDir, scenario.expected.secondScreenshot);
            await homePage.takeScreenshot(secondPath);
            screenshots.push(`../screenshots/${scenario.expected.secondScreenshot}`);
          }
          break;
        }

        case 'security_and_resilience': {
          scenarioLogger.info('Exécution de l\'audit de sécurité HTTP/CORS sur api.ozeroute.com et sous-domaines...');
          const testOrigin = 'https://evil-external-site.com';
          const corsRes = await fetch(`${config.apiUrl}/v1/activity_sites?locale=fr`, {
            headers: { 'Origin': testOrigin }
          });
          const allowOrigin = corsRes.headers.get('access-control-allow-origin');
          const allowCreds = corsRes.headers.get('access-control-allow-credentials');

          const mytripRes = await fetch(config.myTripUrl);
          const partnerRes = await fetch(config.partnerUrl);
          const getMissingHeaders = (res) => {
            const missing = [];
            if (!res.headers.get('x-frame-options')) missing.push('XFO');
            if (!res.headers.get('content-security-policy')) missing.push('CSP');
            if (!res.headers.get('strict-transport-security')) missing.push('HSTS');
            if (!res.headers.get('x-content-type-options')) missing.push('XCTO');
            return missing;
          };
          const missingMytrip = getMissingHeaders(mytripRes);
          const missingPartner = getMissingHeaders(partnerRes);

          const secFindings = [];
          if (allowOrigin === testOrigin && allowCreds === 'true') {
            secFindings.push(`1) CORS permissif sur api.ozeroute.com : reflète Origin="${allowOrigin}" avec Access-Control-Allow-Credentials=true.`);
          }
          if (missingMytrip.length > 0 || missingPartner.length > 0) {
            const parts = [];
            if (missingMytrip.length > 0) parts.push(`mytrip.ozeroute.com (${missingMytrip.join(', ')})`);
            if (missingPartner.length > 0) parts.push(`partner.ozeroute.com/fr (${missingPartner.join(', ')})`);
            secFindings.push(`2) Headers de sécurité absents sur ${parts.join(' et ')}.`);
          }
          if (secFindings.length > 0) {
            anomalyDetected = true;
            anomalyDetails = secFindings.join(' ');
            scenarioLogger.log('SÉCURITÉ P1', anomalyDetails);
          }

          await page.setViewportSize(config.viewports.tablet_960);
          const deepLink = bookingPage.buildDeepLinkUrl(
            scenario.input.preset || 'bva_disneyland',
            scenario.input.daysAhead || 4,
            2
          );
          await bookingPage.navigate(deepLink);
          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Échec chargement des offres à 960px');

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await bookingPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }

          const reachedCheckout = await bookingPage.selectFirstAvailableVehicle();
          const checkoutOk = await checkoutPage.isCheckoutReached();
          if (reachedCheckout && checkoutOk) {
            scenarioLogger.pass('Tunnel /booking résilient malgré le blocage Adblocker sur r.stripe.com');
          } else {
            throw new Error('Le blocage de r.stripe.com a cassé l\'accès à /booking');
          }
          break;
        }

        case 'checkout_validation_flow': {
          const pax = scenario.input.passengers || { adults: 2, children: 0, babies: 0 };
          const deepLink = bookingPage.buildDeepLinkUrl(
            scenario.input.preset || 'bva_disneyland',
            scenario.input.daysAhead || 5,
            pax.adults
          );
          await bookingPage.navigate(deepLink);
          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Offres non chargées avant validation /booking');

          const reachedCheckout = await bookingPage.selectFirstAvailableVehicle();
          if (!reachedCheckout || !(await checkoutPage.isCheckoutReached())) {
            throw new Error('Page /booking non atteinte pour test de validation');
          }

          const val = await checkoutPage.testEmptySubmitValidation();
          if (!val.stayedOnBooking || val.errors.length === 0) {
            throw new Error(`Validation /booking inattendue (stayedOnBooking=${val.stayedOnBooking}, errors=${val.errors.length})`);
          }

          scenarioLogger.info(`Messages affichés sur /booking : ${val.errors.join(' | ')}`);
          if (val.hasEnglishLeak || val.hasFrenchTypo) {
            anomalyDetected = true;
            const issues = [];
            if (val.hasFrenchTypo) issues.push('faute "Le champs nom/prénom est obligatoire"');
            if (val.hasEnglishLeak) issues.push('message non traduit en anglais ("Invalid phone number") sur interface FR');
            anomalyDetails = `Validation /booking à vide : ${issues.join(' + ')}.`;
            scenarioLogger.log('BUG P2', anomalyDetails);
          }

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await checkoutPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        case 'mobile_e2e_flow': {
          await homePage.navigate('/');
          const homeOv = await homePage.checkHorizontalOverflow();
          scenarioLogger.info(`Mobile Accueil (${homeOv.clientWidth}px) : scrollWidth=${homeOv.scrollWidth}px`);

          const pax = scenario.input.passengers || { adults: 2, children: 0, babies: 0 };
          const deepLink = bookingPage.buildDeepLinkUrl(
            scenario.input.preset || 'bva_disneyland',
            scenario.input.daysAhead || 5,
            pax.adults
          );
          await bookingPage.navigate(deepLink);
          const offersLoaded = await bookingPage.waitForVehicles();
          if (!offersLoaded) throw new Error('Offres non chargées sur mobile (390x844)');
          const resOv = await bookingPage.checkHorizontalOverflow();
          scenarioLogger.info(`Mobile Offres (${resOv.clientWidth}px) : scrollWidth=${resOv.scrollWidth}px`);

          const reachedCheckout = await bookingPage.selectFirstAvailableVehicle();
          if (!reachedCheckout || !(await checkoutPage.isCheckoutReached())) {
            throw new Error('Page /booking non atteinte sur mobile (390x844)');
          }
          const bookOv = await checkoutPage.checkHorizontalOverflow();
          scenarioLogger.info(`Mobile /booking (${bookOv.clientWidth}px) : scrollWidth=${bookOv.scrollWidth}px`);

          const overflows = [];
          if (homeOv.hasOverflow) overflows.push(`Accueil (${homeOv.scrollWidth}>${homeOv.clientWidth})`);
          if (resOv.hasOverflow) overflows.push(`Offres (${resOv.scrollWidth}>${resOv.clientWidth})`);
          if (bookOv.hasOverflow) overflows.push(`/booking (${bookOv.scrollWidth}>${bookOv.clientWidth})`);

          if (overflows.length > 0) {
            anomalyDetected = true;
            anomalyDetails = `Débordement horizontal détecté sur mobile 390px : ${overflows.join(', ')}.`;
            scenarioLogger.log('BUG UI', anomalyDetails);
          } else {
            scenarioLogger.pass('Aucun débordement horizontal détecté sur mobile (Accueil, Offres, /booking)');
          }

          if (scenario.expected.screenshot) {
            const fullPath = path.join(screenshotsDir, scenario.expected.screenshot);
            await checkoutPage.takeScreenshot(fullPath);
            screenshots.push(`../screenshots/${scenario.expected.screenshot}`);
          }
          break;
        }

        default:
          scenarioLogger.warn(`Type de scénario inconnu : ${scenario.type}`);
      }
    } catch (err) {
      status = 'FAIL';
      scenarioLogger.fail(`Erreur sur [${scenario.id}]`, err.message);
    } finally {
      await context.close();
    }

    const durationSec = ((Date.now() - start) / 1000).toFixed(2);
    scenarioLogger.log(status === 'PASS' ? 'PASS' : 'FAIL', `Scénario [${scenario.id}] terminé en ${durationSec}s`);
    console.log('');

    results.push({
      id: scenario.id,
      title: scenario.title,
      category: scenario.category,
      status,
      durationSec: parseFloat(durationSec),
      anomalyDetected,
      anomalyDetails,
      screenshot: screenshots[0] || null,
      screenshots,
      logs: scenarioLogger.getEntries()
    });
  }

  await browser.close();

  const totalDurationSec = ((Date.now() - suiteStartTime) / 1000).toFixed(2);
  const passedCount = results.filter(r => r.status === 'PASS').length;
  const failedCount = results.filter(r => r.status === 'FAIL').length;
  const anomaliesCount = results.filter(r => r.anomalyDetected).length;

  masterLogger.pass(`Suite terminée : ${passedCount}/${results.length} scénarios validés, ${failedCount} échec(s), ${anomaliesCount} anomalie(s) en ${totalDurationSec}s`);
  const reportOpts = scenarioFilter
    ? { summaryName: 'scenario_summary.json', htmlName: 'scenario_report.html' }
    : {};
  reporter.generateReport(results, totalDurationSec, reportOpts);

  console.log('\n----------------------------------------------------------------------');
  console.log('                     RÉSUMÉ DE L\'EXÉCUTION QA                        ');
  console.log('----------------------------------------------------------------------');
  console.log(`  Scénarios exécutés   : ${results.length}`);
  console.log(`  Scénarios validés    : ${passedCount}`);
  console.log(`  Échecs               : ${failedCount}`);
  console.log(`  Bugs / Failles       : ${anomaliesCount}`);
  console.log(`  Durée totale         : ${totalDurationSec}s`);
  console.log(`  Rapport HTML         : reports/${reportOpts.htmlName || 'report.html'}`);
  console.log(`  Synthèse JSON        : reports/${reportOpts.summaryName || 'summary.json'}`);
  console.log(`  Journal d'exécution  : reports/${scenarioFilter ? 'scenario_execution.log' : 'execution.log'}`);
  console.log('----------------------------------------------------------------------\n');

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

runSuite().catch(err => {
  console.error('Erreur:', err);
  process.exit(1);
});
