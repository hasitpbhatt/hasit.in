/**
 * memory-game.js — Memory Match Game for TRX Faucet
 * 12 cards, 6 pairs, flip animation, match counter
 */
(function () {
  'use strict';

  // 12 emojis (6 pairs)
  var EMOJI_PAIRS = ['🐱', '🐶', '🐭', '🐹', '🐰', '🦊'];

  var area = document.getElementById('game_area');
  if (!area) return;

  var cardsEl = document.getElementById('game_cards');
  var statusEl = document.getElementById('game_status');
  var submitBtn = document.getElementById('claimbtn');
  var readinessEl = document.getElementById('claim-readiness');
  var addressInput = document.querySelector('input[name="address"]');
  var claimForm = document.getElementById('claimForm') || submitBtn.form || null;

  if (!cardsEl || !submitBtn) return;

  var POLL_INTERVAL_MS = 500;
  var MAX_POLL_MS = 2 * 60 * 1000;
  var pollTimer = null;
  var pollDeadline = 0;
  var unflipTimer = null;
  var turnstileObserver = null;
  var tornDown = false;

  // Turnstile injects this input asynchronously and may replace it on retry,
  // so always look it up fresh instead of caching a possibly-null element.
  function getTurnstileResponse() {
    return document.querySelector('input[name="cf-turnstile-response"]');
  }

  function hasTurnstileToken() {
    var turnstileResponse = getTurnstileResponse();
    return !!(turnstileResponse && turnstileResponse.value && turnstileResponse.value.length > 0);
  }

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    if (tornDown || pollTimer !== null || document.hidden) return;
    if (hasTurnstileToken()) return;
    pollDeadline = Date.now() + MAX_POLL_MS;
    pollTimer = setInterval(function () {
      if (tornDown || document.hidden || Date.now() >= pollDeadline) {
        stopPolling();
        return;
      }
      checkReadyToClaim();
    }, POLL_INTERVAL_MS);
  }

  function disconnectObserver() {
    if (turnstileObserver) {
      turnstileObserver.disconnect();
      turnstileObserver = null;
    }
  }

  function teardown() {
    tornDown = true;
    stopPolling();
    disconnectObserver();
    if (unflipTimer !== null) {
      clearTimeout(unflipTimer);
      unflipTimer = null;
    }
  }

  var state = {
    flipped: [],
    matched: 0,
    done: false,
    lockBoard: false
  };

  function shuffled(array) {
    var a = array.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function createDeck() {
    var deck = [];
    EMOJI_PAIRS.forEach(function (emo) {
      deck.push({ emoji: emo, id: emo + '_a' });
      deck.push({ emoji: emo, id: emo + '_b' });
    });
    return shuffled(deck);
  }

  function render() {
    var deck = createDeck();
    cardsEl.innerHTML = '';
    deck.forEach(function (card) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'game-card';
      btn.dataset.emoji = card.emoji;
      btn.dataset.id = card.id;
       btn.setAttribute('aria-label', 'Card ' + (cardsEl.children.length + 1) + ', face down');
       btn.setAttribute('aria-pressed', 'false');
       btn.innerHTML =
        '<span class="card-back">?</span>' +
        '<span class="card-front">' + card.emoji + '</span>';
      btn.addEventListener('click', onCardClick);
      cardsEl.appendChild(btn);
    });
    state.flipped = [];
    state.matched = 0;
    state.done = false;
    state.lockBoard = false;
    updateStatus('Flip and match all emoji pairs to unlock the faucet claim.');
  }

  function updateStatus(msg, isSuccess) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.className = 'game-status' + (isSuccess ? ' success' : '');
  }

  function onCardClick(e) {
    var card = e.currentTarget;
    if (state.lockBoard) return;
    if (card.classList.contains('flipped') || card.classList.contains('matched')) return;
    if (state.flipped.length >= 2) return;

    flipCard(card);
    state.flipped.push(card);

    if (state.flipped.length === 2) {
      state.lockBoard = true;
      checkMatch();
    }
  }

  function flipCard(card) {
    card.classList.add('flipped');
    card.setAttribute('aria-pressed', 'true');
    card.setAttribute('aria-label', 'Card showing ' + card.dataset.emoji);
  }

  function unflipCards() {
    state.flipped.forEach(function (card) {
      card.classList.remove('flipped');
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', 'Card face down');
    });
    state.flipped = [];
    state.lockBoard = false;
  }

  function checkMatch() {
    var emoji1 = state.flipped[0].dataset.emoji;
    var emoji2 = state.flipped[1].dataset.emoji;

    if (emoji1 === emoji2) {
      markMatched();
    } else {
      unflipTimer = setTimeout(function () {
        unflipTimer = null;
        unflipCards();
      }, 1000);
    }
  }

  function markMatched() {
    state.flipped.forEach(function (card) {
      card.classList.remove('flipped');
      card.classList.add('matched');
      card.setAttribute('aria-label', 'Matched card showing ' + card.dataset.emoji);
      card.setAttribute('aria-pressed', 'true');
      card.removeEventListener('click', onCardClick);
    });
    state.matched += 1;
    state.flipped = [];
    state.lockBoard = false;

    updateStatus('Matched ' + state.matched + ' of ' + EMOJI_PAIRS.length + ' pairs', true);
    var progressEl = document.getElementById('game-progress');
    if (progressEl) progressEl.textContent = state.matched + ' of ' + EMOJI_PAIRS.length + ' pairs matched';

    if (state.matched === EMOJI_PAIRS.length) {
      state.done = true;
      gameComplete();
    }
  }

  function gameComplete() {
    updateStatus('All pairs matched! Complete the security check and claim your TRX.', true);
    if (window.showTrxToast) window.showTrxToast('Game solved! Complete the captcha to claim.');
    checkReadyToClaim();
  }

  function checkReadyToClaim() {
    var hasAddress = !!(addressInput && addressInput.value.trim().length > 0);
    var hasTurnstile = hasTurnstileToken();

    if (hasTurnstile) {
      stopPolling();
    }

    var nextReadiness;
    if (state.done && hasAddress && hasTurnstile) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Claim your TRX!';
      nextReadiness = 'Ready to claim. Select the button to submit your request.';
    } else {
      submitBtn.disabled = true;
      var remaining = [];
      if (!hasAddress) remaining.push('enter your TRON address');
      if (!hasTurnstile) remaining.push('complete the security check');
      if (!state.done) remaining.push('match all card pairs');
      nextReadiness = 'To continue, ' + remaining.join(', then ') + '.';
    }
    if (readinessEl && readinessEl.textContent !== nextReadiness) {
      readinessEl.textContent = nextReadiness;
    }
  }

  // Listen for address input and change events
  if (addressInput) {
    addressInput.addEventListener('input', checkReadyToClaim);
    addressInput.addEventListener('change', checkReadyToClaim);
  }

  // Observe late Turnstile DOM insertion/replacement without polling forever
  if (typeof MutationObserver === 'function') {
    var turnstileContainer = claimForm && typeof claimForm.querySelector === 'function'
      ? claimForm.querySelector('.cf-turnstile')
      : null;
    var observeRoot = turnstileContainer || claimForm || document.body;
    if (observeRoot) {
      turnstileObserver = new MutationObserver(function (records) {
        if (tornDown) return;
        for (var i = 0; i < records.length; i++) {
          var target = records[i] && records[i].target;
          if (target === readinessEl || target === statusEl) continue;
          checkReadyToClaim();
          return;
        }
      });
      turnstileObserver.observe(observeRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['value']
      });
    }
  }

  // Stop timers and observers on submission, hidden tab, or page teardown
  if (claimForm) {
    claimForm.addEventListener('submit', function (e) {
      if (e && e.defaultPrevented) return;
      teardown();
    });
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopPolling();
      } else if (!tornDown && !hasTurnstileToken()) {
        checkReadyToClaim();
        startPolling();
      }
    });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', teardown);
    window.addEventListener('beforeunload', teardown);
  }

  // Initialize
  render();
  checkReadyToClaim();
  startPolling();

  // Turnstile callback hooks (see the .cf-turnstile element in templates.ts)
  window.trxTurnstileSolved = checkReadyToClaim;
  window.trxTurnstileExpired = function () {
    checkReadyToClaim();
    startPolling();
  };

  // Expose for testing
  window.trxMemoryGame = {
    render: render,
    state: state,
    checkReadyToClaim: checkReadyToClaim,
    teardown: teardown,
    isPolling: function () { return pollTimer !== null; }
  };
})();
