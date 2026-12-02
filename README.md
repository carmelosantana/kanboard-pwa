# Pwa

Installable phone app shell for Kanboard, on Harbor.

## Requirements

- Kanboard 1.2.47 or later
- PHP 8.4 or later
- Harbor 2.5.0 or later
- HTTPS required

Works behind any HTTPS reverse proxy or tunnel.

## Install

On iPhone, open Kanboard in Safari and choose **Install app** from Harbor's **Me** menu to see these steps.

1. Tap the Share button.
2. Choose **Add to Home Screen**.
3. Tap **Add**.

On Android and desktop, use your browser's own install menu for now.

## App icon

Administrators can upload a custom icon under **Settings → Pwa → App icon**. Choose a square PNG or JPEG from 512 × 512 to 4096 × 4096 pixels, up to 2 MB, then select **Upload**. Select **Remove** to restore the default icon.

## Offline

When the network is gone, the app shows an offline page instead of a browser error. Once the server answers again, the app reloads the page you asked for by itself, or you can tap **Retry**. Pages are not kept for reading offline in 1.0. Saved copies of read-only pages are planned for 1.1.

Logging out clears everything the app cached, except the offline page and its icon.
