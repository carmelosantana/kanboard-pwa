"use strict";

(() => {
    const tags = document.querySelectorAll('meta[name="viewport"]');
    for (let index = 0; index < tags.length - 1; index++) {
        tags[index].remove();
    }

    for (const icon of document.querySelectorAll('link[rel="apple-touch-icon"]:not([data-pwa])')) {
        icon.remove();
    }
})();
