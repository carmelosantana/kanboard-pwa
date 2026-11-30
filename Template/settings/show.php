<div class="page-header">
    <h2>Pwa</h2>
</div>

<div data-slot="settings-page" data-layout="split">
    <form method="post" action="<?= $this->url->href('PwaSettingsController', 'save', ['plugin' => 'Pwa']) ?>" data-settings-form>
        <?= $this->form->csrf() ?>
        <section data-slot="settings-section">
            <header><h3><?= t('App settings') ?></h3></header>
            <div data-part="body">
                <div data-slot="setting" data-width="md">
                    <?= $this->form->label(t('App name'), 'pwa_app_name') ?>
                    <p class="form-help" data-part="desc" id="pwa-app-name-desc"><?= t('The name shown when the app is installed. Leave blank to use Kanboard.') ?></p>
                    <div data-part="control">
                        <?= $this->form->text('pwa_app_name', $values, [], ['maxlength="64"', 'aria-describedby="pwa-app-name-desc"']) ?>
                    </div>
                </div>
            </div>
        </section>
        <div class="form-actions" data-slot="save-bar">
            <span data-part="state" role="status"><?= t('All changes saved') ?></span>
            <button type="button" class="btn" data-action="discard"><?= t('Discard') ?></button>
            <button type="submit" class="btn btn-blue"><?= t('Save') ?></button>
        </div>
    </form>

    <section data-slot="settings-section">
        <header><h3><?= t('Readiness') ?></h3></header>
        <div data-part="body">
            <ul>
                <?php foreach (['secure-context' => t('Secure context'), 'manifest' => t('Manifest'), 'service-worker' => t('Service worker')] as $check => $label): ?>
                    <li data-pwa-check="<?= $check ?>" data-state="pending">
                        <span id="pwa-check-<?= $check ?>"><?= $this->text->e($label) ?></span>
                        <output aria-labelledby="pwa-check-<?= $check ?>" data-ok="<?= $this->text->e(t('Passed')) ?>" data-fail="<?= $this->text->e(t('Failed')) ?>"><?= t('Checking…') ?></output>
                    </li>
                <?php endforeach ?>
            </ul>
        </div>
    </section>

    <section data-slot="settings-section">
        <header><h3><?= t('HTTPS guide') ?></h3></header>
        <div data-part="body">
            <p><?= t('Choose one of these options to serve Kanboard over HTTPS and make the app installable.') ?></p>
            <ul>
                <li><?= t("A reverse proxy with Let's Encrypt") ?></li>
                <li>Cloudflare Tunnel</li>
                <li>Tailscale serve</li>
            </ul>
            <p><?= t('For local development, localhost counts as secure for testing.') ?></p>
        </div>
    </section>
</div>

<script src="<?= $this->text->e($this->url->dir().'plugins/Pwa/Assets/readiness.js') ?>" defer></script>
