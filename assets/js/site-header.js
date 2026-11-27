(function (window, document) {
  'use strict';
  let closeMobile = () => {};
  function trapFocus(event, container) {
    if (event.key !== 'Tab') return;
    const controls = [...container.querySelectorAll('a[href], button, input')].filter(element => !element.disabled);
    if (!controls.length) return;
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
  }
function initTheme() {
  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const themeToggleMobile = document.getElementById('theme-toggle-mobile');

  function getPreferredTheme() {
    const saved = localStorage.getItem('theme');
    if (saved) return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('theme', theme);
  }

  // Initial theme setup
  applyTheme(getPreferredTheme());

  function toggleTheme() {
    const currentTheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
    applyTheme(newTheme);
  }

  if (themeToggleBtn && !themeToggleBtn.dataset.siteBound) {
    themeToggleBtn.dataset.siteBound = 'true';
    themeToggleBtn.addEventListener('click', toggleTheme);
  }
  if (themeToggleMobile && !themeToggleMobile.dataset.siteBound) {
    themeToggleMobile.dataset.siteBound = 'true';
    themeToggleMobile.addEventListener('click', toggleTheme);
  }

  // Listen to system preference changes
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (!localStorage.getItem('theme')) {
      applyTheme(e.matches ? 'dark' : 'light');
    }
  });
}

function initMobileNav() {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const closeBtn = document.getElementById('mobile-menu-close');
  const mobileDrawer = document.getElementById('mobile-drawer');
  const mobileBackdrop = document.getElementById('mobile-backdrop');
  const mobileLinks = document.querySelectorAll('.mobile-nav-link');
  if (!menuBtn || menuBtn.dataset.siteBound) return;
  menuBtn.dataset.siteBound = 'true';

  function openMenu() {
    if (!mobileDrawer || !mobileBackdrop) return;
    mobileBackdrop.classList.remove('hidden', 'opacity-0');
    mobileBackdrop.classList.add('opacity-100');
    mobileDrawer.classList.remove('translate-x-full');
    mobileDrawer.classList.add('translate-x-0');
    document.body.style.overflow = 'hidden';
    mobileDrawer.inert = false;
    mobileDrawer.setAttribute('aria-hidden', 'false');
    menuBtn.setAttribute('aria-expanded', 'true');
    mobileLinks[0]?.focus();
  }

  function closeMenu() {
    if (!mobileDrawer || !mobileBackdrop) return;
    mobileDrawer.classList.remove('translate-x-0');
    mobileDrawer.classList.add('translate-x-full');
    mobileBackdrop.classList.remove('opacity-100');
    mobileBackdrop.classList.add('opacity-0');
    setTimeout(() => {
      mobileBackdrop.classList.add('hidden');
    }, 250);
    document.body.style.overflow = '';
    mobileDrawer.inert = true;
    mobileDrawer.setAttribute('aria-hidden', 'true');
    menuBtn.setAttribute('aria-expanded', 'false');
  }
  closeMobile = closeMenu;
  document.addEventListener('keydown', event => {
    if (mobileDrawer.getAttribute('aria-hidden') !== 'false') return;
    if (event.key === 'Escape') { closeMenu(); menuBtn.focus(); }
    trapFocus(event, mobileDrawer);
  });

  if (menuBtn) menuBtn.addEventListener('click', openMenu);
  if (closeBtn) closeBtn.addEventListener('click', closeMenu);
  if (mobileBackdrop) mobileBackdrop.addEventListener('click', closeMenu);

  mobileLinks.forEach(link => {
    link.addEventListener('click', closeMenu);
  });
}

function initSearchModal() {
  const searchModal = document.getElementById('site-search-modal');
  const searchInput = document.getElementById('site-search-input');
  const searchResults = document.getElementById('site-search-results');
  const searchTriggers = document.querySelectorAll('.open-search-trigger');
  const searchCloseBtn = document.getElementById('site-search-close-btn');
  if (!searchModal || searchModal.dataset.siteBound) return;
  searchModal.dataset.siteBound = 'true';

  const searchableIndex = [
    { title: "Blog & Publications Library", category: "Library", desc: "Articles, academic toolkits, research guides, and downloadable publications by Maryam Irekeola, PhD.", href: "/blog" },
    { title: "InsightSpace.Co Community", category: "Community", desc: "Digital platform & community on TikTok and Instagram helping PhD researchers communicate their work clearly beyond academia.", href: "/#insightspace" },
    { title: "TikTok Channel — @Insightspace.co", category: "Social", desc: "Short-form actionable research communication and PhD insights.", href: "https://www.tiktok.com/@Insightspace.co" },
    { title: "Instagram Community — @insightspace.co", category: "Social", desc: "Visual carousels, academic career design, and researcher mindset content.", href: "https://www.instagram.com/insightspace.co" },
    { title: "BAM 2026 Conference Paper", category: "Publication", desc: "Impact Evaluation in 6G Trials: Integrating Key Value Indicators for Sustainability Assessment.", href: "/#research" },
    { title: "AMCIS 2026 Conference Paper", category: "Publication", desc: "Civic-Integrated Sustainability Assessment of Sixth Generation Technology Innovations: Case of the 6G-VERSUS.", href: "/#research" },
    { title: "EU 6G-VERSUS Project Deliverable", category: "Deliverable", desc: "Horizon Europe sustainability assessment frameworks and multidimensional impact indicators for emerging 6G infrastructure.", href: "/#research" },
    { title: "Toolkit for Lecturers: Run Your Own Hackathon!", category: "Pedagogy", desc: "Kingston University practical guide for higher education staff engaging students with sustainability.", href: "/#research" },
    { title: "EmpowerWIT London Speaking", category: "Speaking", desc: "“You Do Not Have To Have Arrived” (Leadership Beyond Authority) on Community and Keynote stages.", href: "/#speaking" },
    { title: "Black Women in Tech Masterclass", category: "Speaking", desc: "Pivot with Purpose: Cognitive biases and structured decision making in career transitions.", href: "/#speaking" },
    { title: "British Academy of Management (BAM ECAN)", category: "Appointment", desc: "Early Career Academic Network Committee Associate representing ECR community.", href: "/#about" },
    { title: "About Maryam Irekeola", category: "About", desc: "PhD Researcher, 6G-VERSUS Research Associate, and Founder of InsightSpace.Co.", href: "/#about" },
    { title: "Request Collaboration & Contact", category: "Contact", desc: "Get in touch for speaking engagements, research collaboration, or workshops at irekemaryam@gmail.com.", href: "/#contact" }
  ];

  function openSearch() {
    if (!searchModal || !searchInput) return;
    closeMobile();
    searchModal.classList.remove('hidden', 'opacity-0');
    searchModal.classList.add('flex', 'opacity-100');
    searchInput.value = '';
    searchInput.focus();
    renderResults('');
    document.body.style.overflow = 'hidden';
  }

  function closeSearch() {
    if (!searchModal) return;
    searchModal.classList.add('opacity-0');
    setTimeout(() => {
      searchModal.classList.add('hidden');
      searchModal.classList.remove('flex');
    }, 200);
    document.body.style.overflow = '';
  }

  function renderResults(query) {
    if (!searchResults) return;
    const cleanQuery = query.toLowerCase().trim();

    const matches = cleanQuery
      ? searchableIndex.filter(item =>
          item.title.toLowerCase().includes(cleanQuery) ||
          item.desc.toLowerCase().includes(cleanQuery) ||
          item.category.toLowerCase().includes(cleanQuery)
        )
      : searchableIndex.slice(0, 5); // default popular items

    if (matches.length === 0) {
      searchResults.innerHTML = `
        <div class="py-8 text-center text-slate-500 dark:text-slate-400">
          <p class="text-base font-medium">No results found for "${SiteHelpers.escapeHtml(query)}"</p>
          <p class="text-xs text-slate-400 mt-1">Try keywords like 'InsightSpace', 'BAM2026', '6G', or 'Workshop'.</p>
        </div>
      `;
      return;
    }

    searchResults.innerHTML = matches.map(item => `
      <a href="${item.href}" class="search-result-item block p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-teal-50 dark:hover:bg-teal-900/20 border border-slate-100 dark:border-slate-700/60 transition group">
        <div class="flex items-center justify-between mb-1">
          <span class="font-semibold text-slate-900 dark:text-white group-hover:text-teal-600 dark:group-hover:text-teal-400 text-sm">${item.title}</span>
          <span class="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">${item.category}</span>
        </div>
        <p class="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">${item.desc}</p>
      </a>
    `).join('');

    searchResults.querySelectorAll('.search-result-item').forEach(el => {
      el.addEventListener('click', () => {
        closeSearch();
      });
    });
  }

  searchTriggers.forEach(btn => btn.addEventListener('click', openSearch));
  if (searchCloseBtn) searchCloseBtn.addEventListener('click', closeSearch);

  if (searchModal) {
    searchModal.addEventListener('click', (e) => {
      if (e.target === searchModal) closeSearch();
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      renderResults(e.target.value);
    });
  }

  // Keyboard shortcut Ctrl/Cmd + K
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (searchModal.classList.contains('hidden')) {
        openSearch();
      } else {
        closeSearch();
      }
    }
    if (!searchModal.classList.contains('hidden')) trapFocus(e, searchModal);
    if (e.key === 'Escape' && !searchModal.classList.contains('hidden')) {
      closeSearch();
    }
  });
}

function initBookingModal() {
  const bookingModal = document.getElementById('site-booking-modal');
  const bookingTriggers = document.querySelectorAll('.open-booking-trigger');
  const bookingCloseBtn = document.getElementById('site-booking-close-btn');
  if (!bookingModal || bookingModal.dataset.siteBound) return;
  bookingModal.dataset.siteBound = 'true';

  function openBooking() {
    if (!bookingModal) return;
    closeMobile();
    bookingModal.classList.remove('hidden', 'opacity-0');
    bookingModal.classList.add('flex', 'opacity-100');
    document.body.style.overflow = 'hidden';
  }

  function closeBooking() {
    if (!bookingModal) return;
    bookingModal.classList.add('opacity-0');
    setTimeout(() => {
      bookingModal.classList.add('hidden');
      bookingModal.classList.remove('flex');
    }, 200);
    document.body.style.overflow = '';
  }

  bookingTriggers.forEach(btn => btn.addEventListener('click', openBooking));
  if (bookingCloseBtn) bookingCloseBtn.addEventListener('click', closeBooking);

  if (bookingModal) {
    bookingModal.addEventListener('click', (e) => {
      if (e.target === bookingModal) closeBooking();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (!bookingModal.classList.contains('hidden')) trapFocus(e, bookingModal);
    if (e.key === 'Escape' && bookingModal && !bookingModal.classList.contains('hidden')) {
      closeBooking();
    }
  });
}
  function init() { initTheme(); initMobileNav(); initSearchModal(); initBookingModal(); }
  window.SiteHeader = { init, initTheme, initMobileNav, initSearchModal, initBookingModal };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window, document);
