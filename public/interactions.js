document.addEventListener('DOMContentLoaded', function() {
    // Toast Notification System
    const toast = document.createElement('div');
    toast.className = 'trx-toast';
    document.body.appendChild(toast);

    window.showTrxToast = function(message) {
        toast.textContent = message;
        toast.classList.add('show');
        setTimeout(() => {
            toast.classList.remove('show');
        }, 3000);
    };

    // Clipboard Copy Helper
    document.querySelectorAll('.copy-trigger').forEach(trigger => {
        trigger.addEventListener('click', function(e) {
            e.preventDefault();
        const textToCopy = this.getAttribute('data-copy');
        if (textToCopy) {
                const copied = () => {
                    window.showTrxToast('Referral link copied.');
                    const status = document.getElementById('referral-copy-status');
                    if (status) status.textContent = 'Referral link copied to clipboard.';
                };
                const failed = () => {
                    window.showTrxToast('Could not copy the referral link. Select and copy it manually.');
                    const status = document.getElementById('referral-copy-status');
                    if (status) status.textContent = 'Could not copy the referral link. Select and copy it manually.';
                };
                if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(textToCopy).then(copied).catch(() => {
                    // Fallback
                    const textarea = document.createElement('textarea');
                    textarea.value = textToCopy;
                    textarea.style.position = 'fixed';
                    document.body.appendChild(textarea);
                    textarea.select();
                    try {
                        if (document.execCommand('copy')) copied();
                        else failed();
                    } catch (err) {
                        failed();
                    }
                    document.body.removeChild(textarea);
                });
                else failed();
            }
        });
    });

    // Wallet address input live validation (Optimized for INP)
    const addressInput = document.querySelector('input[name="address"]');
    const referralLinkInput = document.getElementById('referral-link');
    const copyReferralBtn = document.getElementById('copy-referral');
    if (addressInput) {
        let validationFrame = null;
        addressInput.addEventListener('input', function() {
            const val = this.value.trim();
            const inputEl = this;
            if (validationFrame) cancelAnimationFrame(validationFrame);
            validationFrame = requestAnimationFrame(() => {
                const tronRegex = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
                if (val === '') {
                    inputEl.style.borderColor = 'var(--border-strong)';
                    inputEl.removeAttribute('aria-invalid');
                } else if (tronRegex.test(val)) {
                    inputEl.style.borderColor = 'var(--success)';
                    inputEl.removeAttribute('aria-invalid');
                } else {
                    inputEl.style.borderColor = 'var(--danger)';
                    inputEl.setAttribute('aria-invalid', 'true');
                }

                // Keep the referral link in sync with the typed address.
                if (referralLinkInput && tronRegex.test(val)) {
                    const link = window.location.origin + '/?r=' + encodeURIComponent(val);
                    referralLinkInput.value = link;
                    if (copyReferralBtn) copyReferralBtn.setAttribute('data-copy', link);
                }
            });
        });
    }

    // Cooldown / streak countdowns. Several can be on one page (the cooldown
    // clock and the streak deadline), and cooldowns are often hours long, so
    // render HH:MM:SS instead of letting minutes grow past 60.
    function formatCountdown(total) {
        const safe = Math.max(0, Math.floor(total));
        const hours = Math.floor(safe / 3600);
        const mins = Math.floor((safe % 3600) / 60);
        const secs = safe % 60;
        return [hours, mins, secs].map(n => String(n).padStart(2, '0')).join(':');
    }

    document.querySelectorAll('.trx-countdown').forEach(countdownEl => {
        let secondsLeft = parseInt(countdownEl.getAttribute('data-seconds') || '0', 10);
        if (!(secondsLeft > 0)) return;
        // Only the cooldown clock reloads on expiry; a streak deadline timer must
        // not, or it would wipe a half-filled claim form at UTC midnight.
        const reloadOnExpiry = countdownEl.getAttribute('data-reload') === 'true';
        countdownEl.textContent = formatCountdown(secondsLeft);
        const interval = setInterval(() => {
            secondsLeft--;
            if (secondsLeft <= 0) {
                clearInterval(interval);
                countdownEl.textContent = formatCountdown(0);
                if (reloadOnExpiry) location.reload();
            } else {
                countdownEl.textContent = formatCountdown(secondsLeft);
            }
        }, 1000);
    });

    // Dropdown menu for nav
    const dropdownTrigger = document.querySelector('.nav-dropdown-trigger');
    const dropdownMenu = document.querySelector('.nav-dropdown-menu');
    if (dropdownTrigger && dropdownMenu) {
        dropdownTrigger.addEventListener('click', function(e) {
            e.stopPropagation();
            const expanded = this.getAttribute('aria-expanded') === 'true';
            this.setAttribute('aria-expanded', (!expanded).toString());
            dropdownMenu.style.display = expanded ? 'none' : 'block';
        });
        document.addEventListener('click', function() {
            dropdownTrigger.setAttribute('aria-expanded', 'false');
            dropdownMenu.style.display = 'none';
        });
    }
});
