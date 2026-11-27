// Homepage interactions. Navigation is shared with the library and article pages.
document.addEventListener('DOMContentLoaded', () => {
  initHeroBadgeCycle();
  initContactForm();
  initAccessibilityFontScaler();
});
function initTheme() { window.SiteHeader.initTheme(); }
function initMobileNav() { window.SiteHeader.initMobileNav(); }
function initSearchModal() { window.SiteHeader.initSearchModal(); }
function initBookingModal() { window.SiteHeader.initBookingModal(); }

function initHeroBadgeCycle() {
  const badgeText = document.getElementById('hero-status-text');
  const badgeContainer = document.getElementById('hero-status-pill');
  if (!badgeText || !badgeContainer) return;

  const roles = [
    "PhD Researcher",
    "founder of insightSpace.co",
    "EU Horizon project Research Associate",
    "Speaker & Research Communication Advocate"
  ];

  let currentIndex = 0;

  setInterval(() => {
    badgeContainer.classList.add('opacity-0', '-translate-y-1');

    setTimeout(() => {
      currentIndex = (currentIndex + 1) % roles.length;
      badgeText.textContent = roles[currentIndex];
      badgeContainer.classList.remove('opacity-0', '-translate-y-1');
      badgeContainer.classList.add('opacity-100', 'translate-y-0');
    }, 300);
  }, 3200);
}

function initContactForm() {
  const form = document.getElementById('contact-form');
  const successBox = document.getElementById('contact-success-box');
  const submitBtn = document.getElementById('contact-submit-btn');
  const resetBtn = document.getElementById('contact-reset-btn');

  if (!form || !successBox) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `
        <svg class="animate-spin -ml-1 mr-2 h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
        </svg>
        Sending to Maryam...
      `;
    }

    try {
      const formData = new FormData(form);
      const response = await fetch("https://formsubmit.co/ajax/irekemaryam@gmail.com", {
        method: "POST",
        headers: {
          'Accept': 'application/json'
        },
        body: formData
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok && (data.success === "true" || data.success === true)) {
        form.classList.add('hidden');
        successBox.classList.remove('hidden');
      } else {
        alert('Your message could not be sent. Please try again or use the email link.');
      }
    } catch (error) {
      alert('Your message could not be sent. Please try again or use the email link.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `Send Message <i class="uil uil-arrow-right ml-1"></i>`;
      }
    }
  });

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      form.reset();
      form.classList.remove('hidden');
      successBox.classList.add('hidden');
    });
  }
}

/* ==========================================================================
   7. Accessibility Font Scaler Widget
   ========================================================================== */
function initAccessibilityFontScaler() {
  window.SiteAccessibility.initFontSizeControls();
}
