// Page de paiement / coordonnées passager (/booking)

const BasePage = require('./BasePage');

class CheckoutPage extends BasePage {
  constructor(page, logger) {
    super(page, logger);
  }

  async isCheckoutReached() {
    await this.clearOverlays();
    const state = await this.page.evaluate(() => {
      const url = window.location.href;
      const bodyText = document.body.innerText || '';
      const hasFirstName = !!document.querySelector('input[name="passenger.firstName"]');
      const hasPayBtn = Array.from(document.querySelectorAll('button')).some(b => /Payer|Pay/i.test(b.innerText || ''));
      const totalPriceMatch = bodyText.match(/\d+[,.]\d+\s*€/);
      return {
        isBookingUrl: url.includes('/booking'),
        hasFirstName,
        hasPayBtn,
        totalPrice: totalPriceMatch ? totalPriceMatch[0] : null
      };
    });

    const reached = state.isBookingUrl && (state.hasFirstName || state.hasPayBtn);
    if (reached) {
      this.logger.pass(`Page /booking chargée — Prix total : ${state.totalPrice || 'affiché'}`);
    } else {
      this.logger.fail(`Page /booking non atteinte (URL : ${this.page.url()})`);
    }
    return reached;
  }

  async fillPassengerDetails(client = {}) {
    await this.clearOverlays();
    const firstName = client.firstName || 'Amenallah';
    const lastName = client.lastName || 'Jerbi';
    const email = client.email || 'amenallah.jerbi@esprit.tn';
    const phone = client.phone || '+33612345678';

    this.logger.info(`Remplissage coordonnées passager : ${firstName} ${lastName}`);

    const mrLabel = this.page.locator('label:has-text("Monsieur"), label:has-text("Mr")').first();
    if (await mrLabel.count() > 0 && await mrLabel.isVisible()) {
      await mrLabel.click({ timeout: 2000 }).catch(() => {});
    }

    const fnInput = this.page.locator('input[name="passenger.firstName"]').first();
    if (await fnInput.count() > 0) {
      await this.showStep(`Saisie Prénom : ${firstName}`, fnInput);
      await fnInput.fill(firstName);
    }

    const lnInput = this.page.locator('input[name="passenger.lastName"]').first();
    if (await lnInput.count() > 0) {
      await this.showStep(`Saisie Nom : ${lastName}`, lnInput);
      await lnInput.fill(lastName);
    }

    const emInput = this.page.locator('input[name="passenger.email"]').first();
    if (await emInput.count() > 0) {
      await this.showStep(`Saisie Email : ${email}`, emInput);
      await emInput.fill(email);
    }

    const telInput = this.page.locator('input[type="tel"]').first();
    if (await telInput.count() > 0) {
      let normalizedPhone = (phone || '+33612345678').trim();
      if (/^0\d{9}$/.test(normalizedPhone.replace(/\s+/g, ''))) {
        normalizedPhone = '+33' + normalizedPhone.replace(/\s+/g, '').slice(1);
      } else if (/^\d{9}$/.test(normalizedPhone.replace(/\s+/g, ''))) {
        normalizedPhone = '+33' + normalizedPhone.replace(/\s+/g, '');
      }
      await this.showStep(`Saisie Téléphone : ${normalizedPhone}`, telInput);
      await telInput.click();
      await telInput.fill(normalizedPhone);
      const val = await telInput.inputValue();
      if (val.replace(/\D/g, '').length < 8) {
        await telInput.click();
        await this.page.keyboard.press('Control+A');
        await telInput.pressSequentially(normalizedPhone, { delay: 15 });
      }
      this.logger.info(`Téléphone saisi : ${await telInput.inputValue()}`);
    }

    let terminalVerified = false;
    let terminalName = null;
    const terminalInput = this.page.locator('input[placeholder*="Terminal" i]').first();
    if (await terminalInput.count() > 0 && await terminalInput.isVisible()) {
      await terminalInput.click();
      await this.page.waitForTimeout(400);
      const opt = this.page.locator('[role="option"]').filter({ hasText: /Terminal 2E|Terminal 1/i }).first();
      const targetOpt = (await opt.count() > 0) ? opt : this.page.locator('[role="option"]').first();
      if (await targetOpt.count() > 0) {
        terminalName = (await targetOpt.innerText()).trim();
        await this.showStep(`Sélection terminal : ${terminalName}`, terminalInput);
        await targetOpt.click();
        await this.page.waitForTimeout(300);
        terminalVerified = true;
        this.logger.info(`Terminal sélectionné : ${terminalName}`);
      }
    } else {
      const preselectedStop = await this.page.evaluate(() => {
        const txt = document.body.innerText || '';
        const match = txt.match(/\b(Terminal 1|Terminal 2E|Terminal 2F)\b/);
        return match ? match[1] : null;
      });
      if (preselectedStop) {
        terminalName = preselectedStop;
        terminalVerified = true;
        this.logger.info(`Arrêt pré-sélectionné vérifié : ${terminalName}`);
      }
    }

    const cgvCheckbox = this.page.locator('input[type="checkbox"]').last();
    const cgvLabel = this.page.locator('text=/J\'accepte les termes|I accept the terms/i').first();
    if (await cgvLabel.count() > 0 && await cgvLabel.isVisible()) {
      await this.showStep('Acceptation des conditions générales (CGV)', cgvLabel);
      if (await cgvCheckbox.count() > 0 && !(await cgvCheckbox.isChecked().catch(() => false))) {
        await cgvCheckbox.check({ force: true }).catch(async () => { await cgvLabel.click(); });
      }
      this.logger.info('Case CGV cochée');
    }

    await this.page.waitForTimeout(500);
    await this.clearOverlays();
    this.logger.pass('Formulaire /booking prêt pour le paiement Stripe');
    return { terminalVerified, terminalName };
  }

  async getDisplayedTotalPrice() {
    await this.clearOverlays();
    return await this.page.evaluate(() => {
      const text = (document.body.innerText || '').replace(/\u200B/g, '');
      const totalMatch = text.match(/Prix[\s\xa0]*total[\s\S]{0,40}?(\d+[,.]\d+\s*€)/i)
        || text.match(/Total[\s\xa0]*price[\s\S]{0,40}?(\d+[,.]\d+\s*€)/i);
      if (totalMatch) return totalMatch[1].replace(/\s+/g, ' ').trim();
      const anyEuro = text.match(/\d+[,.]\d+\s*€/g);
      return anyEuro && anyEuro.length > 0 ? anyEuro[anyEuro.length - 1].replace(/\s+/g, ' ').trim() : null;
    });
  }

  async testEmptySubmitValidation() {
    await this.clearOverlays();
    const payBtn = this.page.locator('button:has-text("Payer"), button:has-text("Pay")').first();
    await payBtn.waitFor({ state: 'visible', timeout: 8000 });
    await this.showStep('Test validation /booking à vide (clic Payer sans saisie)', payBtn);
    this.logger.info('Clic sur Payer avec formulaire vide pour vérifier les messages obligatoires');
    await payBtn.click();
    await this.page.waitForTimeout(1000);

    const stayedOnBooking = this.page.url().includes('/booking');
    const errors = await this.page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('.Mui-error, .MuiFormHelperText-root, [role="alert"]:not(#__next-route-announcer__)'));
      return [...new Set(
        els
          .filter(el => el.offsetParent !== null || el.getBoundingClientRect().height > 0)
          .map(el => (el.innerText || '').replace(/\u200B/g, '').trim())
          .filter(txt => txt.length > 3 && !/Ozeroute - Airport Transfer/i.test(txt))
      )];
    });

    const hasEnglishLeak = errors.some(e => /Invalid phone number/i.test(e));
    const hasFrenchTypo = errors.some(e => /Le champs /i.test(e));
    return { stayedOnBooking, errors, hasEnglishLeak, hasFrenchTypo };
  }
}

module.exports = CheckoutPage;
