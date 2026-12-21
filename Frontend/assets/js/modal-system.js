(function () {
  let pointerDownTarget = null;

  function isModalBackdrop(el) {
    if (!(el instanceof Element)) return false;
    const knownIds = {
      modal: true,
      cartModal: true,
      historyModal: true,
      "format-name-modal": true,
      "preview-overlay": true,
      "public-modal": true,
      "inv-stacked-overlay": true,
      "page-size-modal": true
    };
    if (el.id && knownIds[el.id]) return true;
    if (el.classList.contains("cl-modal")) return true;

    const style = window.getComputedStyle(el);
    if (style.position !== "fixed") return false;
    const rect = el.getBoundingClientRect();
    const coversScreen = rect.width >= window.innerWidth - 2 && rect.height >= window.innerHeight - 2;
    return coversScreen && el.children.length > 0;
  }

  function installBackdropGuard() {
    if (document.documentElement.dataset.mmBackdropGuard === "1") return;
    document.documentElement.dataset.mmBackdropGuard = "1";

    document.addEventListener("pointerdown", (event) => {
      pointerDownTarget = event.target;
    }, true);

    document.addEventListener("mousedown", (event) => {
      pointerDownTarget = event.target;
    }, true);

    document.addEventListener("click", (event) => {
      const backdrop = event.target;
      if (!isModalBackdrop(backdrop)) return;
      if (pointerDownTarget === backdrop) return;
      event.stopImmediatePropagation();
      event.preventDefault();
    }, true);
  }

  function injectLayoutStyles() {
    if (document.getElementById("mm-modal-layout")) return;
    const style = document.createElement("style");
    style.id = "mm-modal-layout";
    style.textContent = `
      #modal:not(.hidden),
      #cartModal:not(.hidden),
      #historyModal:not(.hidden),
      #format-name-modal:not(.hidden),
      #preview-overlay:not(.hidden),
      #public-modal:not(.hidden),
      #inv-stacked-overlay,
      #page-size-modal {
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 12px !important;
        overflow: auto !important;
        box-sizing: border-box !important;
      }
      #modal.hidden,
      #cartModal.hidden,
      #historyModal.hidden,
      #format-name-modal.hidden,
      #preview-overlay.hidden,
      #public-modal.hidden {
        display: none !important;
      }
      #modal > div,
      #cartModal > div,
      #historyModal > .cl-modal-panel,
      #format-name-modal > div,
      #preview-overlay > div,
      #public-modal > div,
      #inv-stacked-box {
        position: relative !important;
        margin: auto !important;
        max-width: min(96vw, 72rem) !important;
        max-height: calc(100dvh - 24px) !important;
        overflow: hidden !important;
      }
      #modalBody,
      #historyBody,
      #public-modal-box {
        max-height: calc(100dvh - 24px) !important;
        overflow-y: auto !important;
      }
      #modalClose,
      #public-modal-close,
      #inv-overlay-close,
      #historyModalClose {
        position: absolute !important;
        top: 10px !important;
        right: 10px !important;
        z-index: 10060 !important;
        display: flex !important;
        visibility: visible !important;
        opacity: 1 !important;
        pointer-events: auto !important;
      }
      #historyModal .cl-modal-panel {
        padding-top: 3.25rem !important;
      }
    `;
    document.head.appendChild(style);
  }

  function getModalElements() {
    const modal = document.getElementById("modal");
    if (!modal) return null;
    const panel =
      modal.querySelector(".modal-content") ||
      modal.querySelector(".ui-modal-panel") ||
      modal.firstElementChild;
    const body = document.getElementById("modalBody") || panel;
    const close = document.getElementById("modalClose") || modal.querySelector(".close");
    return { modal, panel, body, close };
  }

  function openModal() {
    const parts = getModalElements();
    if (!parts) return;
    const { modal } = parts;
    modal.classList.remove("hidden");
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  }

  function closeModal() {
    const parts = getModalElements();
    if (!parts) return;
    const { modal } = parts;
    modal.classList.add("hidden");
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
  }

  function setBody(content) {
    const parts = getModalElements();
    if (!parts || !parts.body) return;
    if (typeof content === "string") {
      parts.body.innerHTML = content;
    } else if (content instanceof Node) {
      parts.body.innerHTML = "";
      parts.body.appendChild(content);
    }
  }

  function bind() {
    const parts = getModalElements();
    if (!parts) return;
    const { modal, panel, close } = parts;

    if (close && !close.dataset.mmModalBound) {
      close.dataset.mmModalBound = "1";
      close.addEventListener("click", closeModal);
    }

    if (!modal.dataset.mmModalBackdropBound) {
      modal.dataset.mmModalBackdropBound = "1";
      modal.addEventListener("click", (event) => {
        if (event.target === modal) closeModal();
      });
    }

    if (panel && !panel.classList.contains("ui-modal-panel")) {
      panel.classList.add("ui-modal-panel");
    }
    if (!modal.classList.contains("ui-modal")) {
      modal.classList.add("ui-modal");
    }

    if (!modal.dataset.mmModalObserverBound) {
      modal.dataset.mmModalObserverBound = "1";
      const observer = new MutationObserver(() => {
        const isHidden = modal.classList.contains("hidden");
        modal.classList.toggle("is-open", !isHidden);
        modal.setAttribute("aria-hidden", isHidden ? "true" : "false");
      });
      observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
    }

    if (!document.body.dataset.mmModalEscBound) {
      document.body.dataset.mmModalEscBound = "1";
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeModal();
      });
    }
  }

  function init() {
    installBackdropGuard();
    injectLayoutStyles();
    bind();
  }

  window.MMModal = {
    init,
    open: openModal,
    close: closeModal,
    setBody,
    get: getModalElements,
  };

  installBackdropGuard();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
