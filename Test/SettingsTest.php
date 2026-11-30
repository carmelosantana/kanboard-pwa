<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Security\Role;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Controller\PwaSettingsController;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class SettingsTest extends Base
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->container['sessionManager'] = $this->createStub(SessionManager::class);
        $this->container['cspRules'] = [];
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };
        (new Plugin($this->container))->initialize();
    }

    public function testAdminSeesSettingsAndReadinessGuide(): void
    {
        $this->assertTrue(class_exists(PwaSettingsController::class), 'The settings controller is missing.');
        $this->signIn(Role::APP_ADMIN);
        $response = $this->dispatch('show');
        $this->assertSame(200, $this->responseProperty($response, 'httpStatusCode'));

        $html = $this->responseProperty($response, 'httpBody');
        $this->assertMatchesRegularExpression('/<h2>Pwa<\/h2>/', $html);
        $this->assertStringContainsString('name="pwa_app_name"', $html);
        $this->assertStringContainsString('name="csrf_token"', $html);
        $this->assertStringContainsString('data-slot="settings-page"', $html);
        $this->assertSame(3, substr_count($html, 'data-pwa-check='));
        $visibleText = html_entity_decode($html, ENT_QUOTES, 'UTF-8');
        foreach ([
            'Secure context', 'Manifest', 'Service worker', 'HTTPS guide',
            "Let's Encrypt", 'Cloudflare Tunnel', 'Tailscale serve', 'localhost counts as secure for testing',
        ] as $text) {
            $this->assertStringContainsString($text, $visibleText);
        }
        $this->assertStringContainsString('/kanboard/plugins/Pwa/Assets/readiness.js', $html);
    }

    public static function names(): iterable
    {
        yield 'trimmed' => ["  Team Board \t", 'Team Board'];
        yield 'capped as characters' => ['  '.str_repeat('é', 65), str_repeat('é', 64)];
        yield 'blank' => [" \t ", 'Kanboard'];
        yield 'zero' => ['0', '0'];
    }

    /** @dataProvider names */
    public function testAdminCanSaveName(string $name, string $expected): void
    {
        $this->signIn(Role::APP_ADMIN);
        $response = $this->dispatch('save', [
            'csrf_token' => $this->container['token']->getCSRFToken(),
            'pwa_app_name' => $name,
        ]);

        $this->assertSame($expected, $this->container['configModel']->get('pwa_app_name'));
        $this->assertSame(
            '/kanboard/?controller=PwaSettingsController&action=show&plugin=Pwa',
            $this->responseProperty($response, 'httpHeaders')['Location']
        );
    }

    public static function invalidTokens(): iterable
    {
        yield 'missing' => [[]];
        yield 'invalid' => [['csrf_token' => 'invalid']];
    }

    /** @dataProvider invalidTokens */
    public function testSaveWithoutValidTokenLeavesNameUntouched(array $token): void
    {
        $this->signIn(Role::APP_ADMIN);
        $this->assertTrue($this->container['configModel']->save(['pwa_app_name' => 'Existing name']));

        $response = $this->dispatch('save', $token + ['pwa_app_name' => 'Different name']);

        $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
        $this->assertSame('Existing name', $this->container['configModel']->get('pwa_app_name'));
    }

    public function testNonAdminCannotViewOrSaveSettings(): void
    {
        $this->signIn(Role::APP_USER);
        $response = $this->dispatch('show');
        $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
        $this->assertStringNotContainsString('Assets/readiness.js', $this->responseProperty($response, 'httpBody'));

        $response = $this->dispatch('save', [
            'csrf_token' => $this->container['token']->getCSRFToken(),
            'pwa_app_name' => 'Different name',
        ]);
        $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
    }

    public function testSidebarLinkIsVisibleOnlyToAdmins(): void
    {
        $templateHook = $this->container['template']->hook;
        $this->signIn(Role::APP_ADMIN);
        $this->assertStringContainsString('>Pwa</a>', $templateHook->render('template:config:sidebar'));
        $this->signIn(Role::APP_USER);
        $this->assertStringNotContainsString('PwaSettingsController', $templateHook->render('template:config:sidebar'));
    }

    private function signIn(string $role): void
    {
        $userModel = $this->container['userModel'];
        $userId = $userModel->create(['username' => 'pwa-'.$role, 'role' => $role]);
        $this->assertGreaterThan(0, $userId);
        $this->container['userSession']->initialize($userModel->getById($userId));
    }

    private function dispatch(string $action, array $post = []): Response
    {
        $query = ['controller' => 'PwaSettingsController', 'action' => $action, 'plugin' => 'Pwa'];
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => $action === 'save' ? 'POST' : 'GET',
            'REQUEST_URI' => '/kanboard/?'.http_build_query($query),
        ], $query, $post);
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])
            ->onlyMethods(['send'])
            ->getMock();
        $response->expects($this->once())->method('send');
        $this->container['response'] = $response;

        $this->container['router']->dispatch();
        (new Runner($this->container))->execute();

        return $response;
    }

    private function responseProperty(Response $response, string $name): mixed
    {
        return (new ReflectionProperty(Response::class, $name))->getValue($response);
    }
}
