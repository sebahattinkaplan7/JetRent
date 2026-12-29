(() => {
  // Apply localized guide text to the selected rental step.
  const setLanguage = (root, language) => {
    root.querySelectorAll('[data-en]').forEach(element => {
      element.dataset.guideTr ??= element.textContent;
      element.textContent = language === 'en' ? element.dataset.en : element.dataset.guideTr;
    });
    root.querySelectorAll('[data-en-label]').forEach(element => {
      element.dataset.guideTrLabel ??= element.getAttribute('aria-label');
      element.setAttribute('aria-label', language === 'en' ? element.dataset.enLabel : element.dataset.guideTrLabel);
    });
  };

  // Connect the guide steps to their navigation buttons.
  const initialize = (root) => {
    const tabList = root.querySelector('.guide-tabs');
    const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
    const panels = tabs.map(tab => root.querySelector(`#${CSS.escape(tab.getAttribute('aria-controls'))}`));

    // Show the chosen guide step and mark its button as active.
    const selectStep = (selectedTab) => {
      tabs.forEach((tab, index) => {
        const selected = tab === selectedTab;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panels[index].hidden = !selected;
      });
    };

    // Give each guide tab a matching panel and support keyboard navigation.
    tabs.forEach((tab, index) => {
      panels[index].setAttribute('role', 'tabpanel');
      panels[index].setAttribute('aria-labelledby', tab.id);
      panels[index].tabIndex = 0;
      tab.addEventListener('click', () => selectStep(tab));
      // Handle keyboard navigation while leaving ordinary text entry to the browser.
      tab.addEventListener('keydown', (event) => {
        const destinations = {
          ArrowLeft: (index + tabs.length - 1) % tabs.length,
          ArrowRight: (index + 1) % tabs.length,
          Home: 0,
          End: tabs.length - 1,
        };
        const nextTab = tabs[destinations[event.key]];
        if (!nextTab) return;
        event.preventDefault();
        selectStep(nextTab);
        nextTab.focus();
      });
    });

    root.querySelectorAll('[data-next]').forEach(button => {
      button.addEventListener('click', () => {
        const nextTab = tabs.find(tab => tab.id === button.dataset.next);
        selectStep(nextTab);
        nextTab.focus();
      });
      button.hidden = false;
    });

    selectStep(tabs[0]);
    tabList.hidden = false;
  };

  window.JetRentRentalGuide = { initialize, setLanguage };
  const standaloneGuide = document.querySelector('.guide-page .guide-content');
  if (standaloneGuide) {
    const language = window.JetRentLanguage.read();
    document.documentElement.lang = language;
    setLanguage(document, language);
    initialize(standaloneGuide);
    window.JetRentLanguage.watch(next => {
      document.documentElement.lang = next;
      setLanguage(document, next);
    });
  }
})();
