document.querySelectorAll('.photo-reel').forEach(reel => {
    const track = reel.querySelector('.photo-reel-track');
    const controls = reel.querySelector('.photo-reel-controls');
    const [previous, next] = controls.querySelectorAll('button');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    function updateControls() {
        const end = track.scrollWidth - track.clientWidth;
        controls.hidden = end <= 2;
        previous.setAttribute('aria-disabled', String(track.scrollLeft <= 2));
        next.setAttribute('aria-disabled', String(track.scrollLeft >= end - 2));
    }

    [previous, next].forEach((button, index) => {
        button.addEventListener('click', () => {
            if (button.getAttribute('aria-disabled') === 'true') return;
            const [first, second] = track.children;
            const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
            const count = Math.max(1, Math.floor(track.clientWidth / step));
            track.scrollBy({
                left: step * count * (index ? 1 : -1),
                behavior: reduceMotion.matches ? 'instant' : 'smooth',
            });
        });
    });

    track.addEventListener('scroll', updateControls, { passive: true });
    window.addEventListener('resize', updateControls);
    updateControls();
});

document.addEventListener('DOMContentLoaded', () => {
    const revealElements = document.querySelectorAll('.reveal');
    const prefersReducedMotion = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || !('IntersectionObserver' in window)) {
        revealElements.forEach(element => element.classList.add('is-visible'));
        return;
    }

    document.documentElement.classList.add('motion-ready');

    const revealObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('is-visible');
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.12 });

    revealElements.forEach(element => revealObserver.observe(element));
});

const bookingForm = document.querySelector('#booking-form');

if (bookingForm) {
    const date = bookingForm.elements.namedItem('date');
    const time = bookingForm.elements.namedItem('time');
    const phone = bookingForm.elements.namedItem('phone');
    const status = bookingForm.querySelector('.booking-status');
    const podolskDate = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Moscow',
        dateStyle: 'short',
    });

    date.min = podolskDate.format(new Date());
    const fields = bookingForm.querySelector('fieldset');
    const note = document.querySelector('#booking-note');
    const call = document.querySelector('.booking-call');
    const phoneFormat = /^(?:\+[1-9][0-9]{6,14}|8[0-9]{10})$/;
    let attempt;

    function updateBookingTimes() {
        const hasDate = date.value !== '' && date.validity.valid;
        time.disabled = !hasDate;
        time.replaceChildren(new Option(hasDate ? 'Выберите время' : 'Сначала выберите дату', ''));
        if (!hasDate) return;

        const weekday = new Date(`${date.value}T00:00:00Z`).getUTCDay();
        // Friday and Saturday service continues on the next calendar date.
        const openAfterMidnight = weekday === 6 || weekday === 0;
        for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
            if (minutes < 13 * 60 && !(openAfterMidnight && minutes < 2 * 60)) continue;
            const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
            const remainder = String(minutes % 60).padStart(2, '0');
            const slot = `${hours}:${remainder}`;
            time.add(new Option(slot, slot));
        }
    }

    date.addEventListener('change', updateBookingTimes);
    updateBookingTimes();

    async function fetchBooking(url, options, timeout) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            return { ok: response.ok, data: await response.json() };
        } finally {
            clearTimeout(timer);
        }
    }

    bookingForm.addEventListener('input', () => {
        phone.setCustomValidity('');
        status.textContent = '';
    });

    bookingForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (fields.disabled) return;

        const enteredPhone = phone.value.trim().replace(/[ ().-]/g, '');
        if (!phoneFormat.test(enteredPhone)) {
            phone.setCustomValidity('Укажите номер с кодом страны через +. Российский номер можно начать с 8.');
            phone.reportValidity();
            return;
        }

        const data = Object.fromEntries(new FormData(bookingForm));
        data.guests = Number(data.guests);
        data.phone = enteredPhone.startsWith('8') ? `+7${enteredPhone.slice(1)}` : enteredPhone;
        const snapshot = JSON.stringify(data);
        if (attempt?.snapshot !== snapshot) {
            attempt = { snapshot, id: crypto.randomUUID() };
        }

        fields.disabled = true;
        status.textContent = 'Отправляем заявку…';

        try {
            const { ok, data: result } = await fetchBooking(bookingForm.action, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...data, requestId: attempt.id }),
            }, 10000);
            if (!ok) {
                status.textContent = result.error || 'Не удалось сохранить заявку.';
                return;
            }
            if (!Number.isSafeInteger(result.id)) {
                throw new Error('Missing booking ID');
            }

            bookingForm.reset();
            updateBookingTimes();
            attempt = undefined;
            status.textContent = `Заявка №${result.id} принята. Мы свяжемся с вами для подтверждения.`;
        } catch {
            status.textContent = 'Не удалось получить ответ сервера. Попробуйте ещё раз.';
        } finally {
            fields.disabled = false;
        }
    });

    async function checkBookingServer() {
        try {
            if (typeof crypto.randomUUID !== 'function') {
                throw new Error('Secure context required');
            }
            const { ok, data } = await fetchBooking(`${bookingForm.action}/status`, {
                mode: 'same-origin',
                cache: 'no-store',
            }, 5000);
            if (!ok || data.bookingAvailable !== true) {
                throw new Error('Booking server unavailable');
            }
            fields.hidden = false;
            fields.disabled = false;
            note.hidden = false;
            call.hidden = true;
        } catch {
            status.textContent = 'Забронировать стол можно по телефону.';
        }
    }

    checkBookingServer();
}

const photoViewer = document.querySelector('.photo-viewer');
if (photoViewer && typeof photoViewer.showModal === 'function') {
    const enlargedPhoto = photoViewer.querySelector('img');
    const navigation = photoViewer.querySelector('.photo-viewer-navigation');
    const position = navigation.querySelector('.photo-viewer-position');
    const interiorPhotos = [...document.querySelectorAll('#gallery .gallery-grid img')];
    let activePhoto;
    let interiorIndex = -1;

    const showPhoto = photo => {
        enlargedPhoto.alt = photo.alt;
        enlargedPhoto.src = photo.src;
    };

    const stepInterior = direction => {
        if (navigation.hidden) return;

        interiorIndex = (interiorIndex + direction + interiorPhotos.length) % interiorPhotos.length;
        showPhoto(interiorPhotos[interiorIndex]);
        position.textContent = `${interiorIndex + 1} / ${interiorPhotos.length}`;
    };

    document.querySelectorAll('main img[alt]:not([alt=""]):not(.hero-image)').forEach(photo => {
        photo.setAttribute('role', 'button');
        photo.setAttribute('aria-label', `Увеличить фото: ${photo.alt}`);
        photo.tabIndex = 0;

        const openPhoto = () => {
            activePhoto = photo;
            interiorIndex = interiorPhotos.indexOf(photo);
            navigation.hidden = interiorIndex < 0 || interiorPhotos.length < 2;
            if (navigation.hidden) {
                showPhoto(photo);
            } else {
                stepInterior(0);
            }
            photoViewer.showModal();
        };

        photo.addEventListener('click', openPhoto);
        photo.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openPhoto();
            }
        });
    });

    photoViewer.querySelector('.photo-viewer-close').addEventListener('click', () => photoViewer.close());
    navigation.querySelector('.photo-viewer-previous').addEventListener('click', () => stepInterior(-1));
    navigation.querySelector('.photo-viewer-next').addEventListener('click', () => stepInterior(1));
    photoViewer.addEventListener('keydown', event => {
        if (navigation.hidden || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;

        event.preventDefault();
        stepInterior(event.key === 'ArrowLeft' ? -1 : 1);
    });
    photoViewer.addEventListener('click', event => {
        if (event.target === photoViewer) photoViewer.close();
    });
    photoViewer.addEventListener('close', () => {
        enlargedPhoto.removeAttribute('src');
        activePhoto?.focus({ preventScroll: true });
    });
}

const backToTop = document.querySelector('.back-to-top');
const pageTop = document.querySelector('#top');

if (backToTop && pageTop) {
    const updateBackToTop = () => {
        backToTop.hidden = window.scrollY < 240;
    };

    window.addEventListener('scroll', updateBackToTop, { passive: true });
    updateBackToTop();

    backToTop.addEventListener('click', () => {
        pageTop.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: 'instant' });
    });
}
