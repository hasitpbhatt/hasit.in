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

    const addressInput = document.querySelector('input[name="address"]');
    const referralAddressInput = document.getElementById('referral-address');
    const referralLinkInput = document.getElementById('referral-link');
    const copyReferralBtn = document.getElementById('copy-referral');
    const createReferralBtn = document.getElementById('create-referral');
    const referralCopyStatus = document.getElementById('referral-copy-status');

    function isFaucetPayEmail(value) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
    }

    function setReferralLink(link, announce) {
        const valid = typeof link === 'string' && link.length > 0 && !link.includes('@');
        if (referralLinkInput) {
            referralLinkInput.value = valid ? link : '';
            referralLinkInput.disabled = !valid;
            referralLinkInput.placeholder = valid ? 'Your private referral link' : 'Create a private link from your email above';
        }
        if (copyReferralBtn) {
            copyReferralBtn.disabled = !valid;
            copyReferralBtn.setAttribute('data-copy', valid ? link : '');
        }
        if (announce && referralCopyStatus) {
            referralCopyStatus.textContent = valid
                ? 'Private referral link ready. Your email is not in the URL.'
                : 'Create a private referral link before copying.';
        }
        return valid;
    }

    // Clipboard Copy Helper
    document.querySelectorAll('.copy-trigger').forEach(trigger => {
        trigger.addEventListener('click', function(e) {
            e.preventDefault();
            const textToCopy = this.getAttribute('data-copy');
            if (!textToCopy) {
                if (referralCopyStatus) referralCopyStatus.textContent = 'Create a private referral link before copying.';
                return;
            }
            const copied = () => {
                window.showTrxToast('Referral link copied.');
                if (referralCopyStatus) referralCopyStatus.textContent = 'Referral link copied to clipboard.';
            };
            const failed = () => {
                window.showTrxToast('Could not copy the referral link. Select and copy it manually.');
                if (referralCopyStatus) referralCopyStatus.textContent = 'Could not copy the referral link. Select and copy it manually.';
            };
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(textToCopy).then(copied).catch(() => {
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
            } else {
                failed();
            }
        });
    });

    // Validate the new email destination without putting it in a referral URL.
    if (addressInput) {
        let validationFrame = null;
        addressInput.addEventListener('input', function() {
            const value = this.value.trim();
            const inputEl = this;
            if (validationFrame) cancelAnimationFrame(validationFrame);
            validationFrame = requestAnimationFrame(() => {
                if (value === '') {
                    inputEl.style.borderColor = 'var(--border-strong)';
                    inputEl.removeAttribute('aria-invalid');
                } else if (isFaucetPayEmail(value)) {
                    inputEl.style.borderColor = 'var(--success)';
                    inputEl.removeAttribute('aria-invalid');
                } else {
                    inputEl.style.borderColor = 'var(--danger)';
                    inputEl.setAttribute('aria-invalid', 'true');
                }
                // Prefill only an untouched referral field; never overwrite an
                // email the visitor deliberately entered there.
                if (referralAddressInput && !referralAddressInput.value) {
                    referralAddressInput.value = value;
                    if (createReferralBtn) createReferralBtn.disabled = !isFaucetPayEmail(value);
                }
            });
        });
    }

    if (referralAddressInput) {
        referralAddressInput.addEventListener('input', function() {
            const valid = isFaucetPayEmail(this.value);
            if (createReferralBtn) createReferralBtn.disabled = !valid;
            this.style.borderColor = this.value.trim() && !valid ? 'var(--danger)' : 'var(--border-strong)';
            if (valid) this.removeAttribute('aria-invalid');
            else if (this.value.trim()) this.setAttribute('aria-invalid', 'true');
            else this.removeAttribute('aria-invalid');
        });
    }

    if (createReferralBtn) {
        createReferralBtn.addEventListener('click', async function() {
            const email = referralAddressInput?.value.trim() || '';
            if (!isFaucetPayEmail(email)) {
                if (referralCopyStatus) referralCopyStatus.textContent = 'Enter a valid FaucetPay email first.';
                referralAddressInput?.setAttribute('aria-invalid', 'true');
                return;
            }
            const session = window.trx?.sessionToken || '';
            const csrf = window.trx?.csrf || '';
            if (!session || !csrf) {
                if (referralCopyStatus) referralCopyStatus.textContent = 'Reload the page to refresh your referral session.';
                return;
            }

            createReferralBtn.disabled = true;
            if (referralCopyStatus) referralCopyStatus.textContent = 'Creating your private referral link…';
            try {
                const response = await fetch('/api/referral', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({ email, session, csrf }),
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data.error || 'Could not create the referral link.');
                if (!setReferralLink(data.link, false)) throw new Error('The server returned an invalid referral link.');
                if (referralCopyStatus) referralCopyStatus.textContent = 'Private referral link ready. Your email is not in the URL.';
            } catch (error) {
                if (referralCopyStatus) referralCopyStatus.textContent = error.message || 'Could not create the referral link. Try again.';
            } finally {
                createReferralBtn.disabled = !isFaucetPayEmail(email);
            }
        });
    }

    // Set the initial state without announcing a new message. A server-rendered
    // legacy link remains copyable; new links are created only by the button.
    setReferralLink(referralLinkInput?.value || '', false);
    if (createReferralBtn && referralAddressInput) {
        createReferralBtn.disabled = !isFaucetPayEmail(referralAddressInput.value);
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
