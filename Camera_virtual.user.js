// ==UserScript==
// @name         Veriff Natural Camera
// @namespace    https://viayoo.com/
// @version      1.1.0
// @description  Câmera virtual com movimento natural e sem piscadura
// @match        *://*/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// ==/UserScript==

(() => {
    'use strict';

    const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (win.__veriffNaturalCameraLoaded) return;
    win.__veriffNaturalCameraLoaded = true;

    const STORAGE_KEY = 'veriff_natural_media_v1';
    const WIDTH = 720;
    const HEIGHT = 1280;
    const FPS = 30;
    const VIDEO_DEVICE = 'veriff-gallery-camera';
    const AUDIO_DEVICE = 'veriff-gallery-microphone';
    const GROUP = 'veriff-gallery-group';

    let active = null;
    let loading = null;
    const audioResources = [];

    function savedMedia() {
        try {
            if (typeof GM_getValue === 'function') {
                return GM_getValue(STORAGE_KEY, '') || '';
            }
        } catch (e) {}
        try {
            return win.localStorage.getItem(STORAGE_KEY) || '';
        } catch (e) {
            return '';
        }
    }

    function saveMedia(data) {
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(STORAGE_KEY, data);
                return true;
            }
        } catch (e) {}

        try {
            win.localStorage.setItem(STORAGE_KEY, data);
            return true;
        } catch (e) {
            return false;
        }
    }

    // Ruído suave no tempo: movimento contínuo, sem saltos entre quadros.
    function noise1D(time, seed) {
        const x = time + seed * 17.17;
        const i = Math.floor(x);
        const f = x - i;
        const u = f * f * (3 - 2 * f);

        const hash = (n) => {
            const value = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
            return (value - Math.floor(value)) * 2 - 1;
        };

        return hash(i) + (hash(i + 1) - hash(i)) * u;
    }

    function setMethod(object, key, fn) {
        if (!object) return;

        try {
            object[key] = fn;
        } catch (e) {
            try {
                Object.defineProperty(object, key, {
                    value: fn,
                    configurable: true,
                    writable: true
                });
            } catch (err) {}
        }

        try {
            Object.defineProperty(fn, 'toString', {
                value: () => `function ${key}() { [native code] }`,
                configurable: true
            });
        } catch (e) {}
    }

    function loadMedia(data) {
        return new Promise((resolve, reject) => {
            const doc = win.document;
            const isVideo = data.indexOf('data:video') === 0;
            const media = isVideo ? doc.createElement('video') : new win.Image();
            let timer;

            const finish = () => {
                win.clearTimeout(timer);
                resolve(media);
            };

            const fail = () => {
                win.clearTimeout(timer);
                reject(new Error('Não foi possível carregar a mídia.'));
            };

            timer = win.setTimeout(fail, 20000);
            media.onload = finish;
            media.onloadeddata = finish;
            media.onerror = fail;

            if (isVideo) {
                media.loop = true;
                media.muted = true;
                media.defaultMuted = true;
                media.autoplay = true;
                media.playsInline = true;
                media.preload = 'auto';
                media.setAttribute('playsinline', '');
                media.setAttribute('webkit-playsinline', '');
                media.style.cssText =
                    'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
                media.src = data;
                (doc.documentElement || doc.body).appendChild(media);

                const play = media.play();
                if (play && play.catch) play.catch(() => {});
            } else {
                media.src = data;
            }
        });
    }

    function addSilentAudio(stream) {
        try {
            const AudioContextClass = win.AudioContext || win.webkitAudioContext;
            if (!AudioContextClass) return;

            const ctx = new AudioContextClass();
            const oscillator = ctx.createOscillator();
            const destination = ctx.createMediaStreamDestination();

            oscillator.connect(destination);
            oscillator.start();

            if (ctx.state === 'suspended') {
                const promise = ctx.resume();
                if (promise && promise.catch) promise.catch(() => {});
            }

            const track = destination.stream.getAudioTracks()[0];
            if (track) {
                track.enabled = false;
                stream.addTrack(track);
            }

            audioResources.push({ ctx, oscillator, destination });
        } catch (e) {}
    }

    function decorateTrack(track) {
        if (!track) return;

        const settings = {
            deviceId: VIDEO_DEVICE,
            width: WIDTH,
            height: HEIGHT,
            frameRate: FPS,
            facingMode: 'user',
            aspectRatio: WIDTH / HEIGHT
        };

        const methods = {
            getSettings: () => ({ ...settings }),
            getCapabilities: () => ({
                deviceId: [VIDEO_DEVICE],
                facingMode: ['user'],
                width: { min: 640, max: WIDTH },
                height: { min: 480, max: HEIGHT },
                frameRate: { min: 15, max: FPS }
            }),
            getConstraints: () => ({
                deviceId: { exact: VIDEO_DEVICE },
                facingMode: 'user',
                width: { ideal: WIDTH },
                height: { ideal: HEIGHT },
                frameRate: { ideal: FPS }
            }),
            applyConstraints: () => Promise.resolve(),
            // Mantém a câmera virtual disponível entre as etapas do Veriff.
            stop: () => {}
        };

        Object.keys(methods).forEach((name) => {
            try {
                Object.defineProperty(track, name, {
                    value: methods[name],
                    configurable: true,
                    writable: true
                });
            } catch (e) {
                try {
                    track[name] = methods[name];
                } catch (err) {}
            }
        });

        try {
            Object.defineProperty(track, 'label', {
                get: () => 'FaceTime HD Camera',
                configurable: true
            });
        } catch (e) {}
    }

    async function buildStream(data) {
        const doc = win.document;
        const media = await loadMedia(data);
        const isVideo = data.indexOf('data:video') === 0;
        const mediaWidth = media.videoWidth || media.naturalWidth || media.width;
        const mediaHeight = media.videoHeight || media.naturalHeight || media.height;

        if (!mediaWidth || !mediaHeight) {
            throw new Error('Dimensões inválidas.');
        }

        const canvas = doc.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        canvas.style.cssText =
            'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0.01;pointer-events:none;';
        (doc.documentElement || doc.body).appendChild(canvas);

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx || typeof canvas.captureStream !== 'function') {
            throw new Error('canvas.captureStream não está disponível.');
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        let lastDraw = 0;

        const draw = (now) => {
            const t = now / 1000;
            let x = 0;
            let y = 0;
            let rotation = 0;
            let zoom = 1;

            // Fotos recebem deriva lenta e pequena rotação/zoom.
            // Vídeos mantêm os quadros originais.
            if (!isVideo) {
                x = noise1D(t * 0.31, 1) * 1.15 +
                    noise1D(t * 0.083, 4) * 0.65;
                y = noise1D(t * 0.27, 2) * 0.95 +
                    noise1D(t * 0.071, 5) * 0.55;
                rotation = noise1D(t * 0.19, 3) * 0.0012;
                zoom = 1 + noise1D(t * 0.16, 6) * 0.0015;
            }

            // Margem para a movimentação nunca expor bordas.
            const margin = 160;
            const scale = Math.max(
                (WIDTH + margin) / mediaWidth,
                (HEIGHT + margin) / mediaHeight
            );
            const drawWidth = mediaWidth * scale;
            const drawHeight = mediaHeight * scale;
            const drawX = (WIDTH - drawWidth) / 2;
            const drawY = (HEIGHT - drawHeight) / 2;

            ctx.save();
            ctx.translate(WIDTH / 2 + x, HEIGHT / 2 + y);
            ctx.rotate(rotation);
            ctx.scale(zoom, zoom);
            ctx.translate(-WIDTH / 2, -HEIGHT / 2);

            try {
                ctx.drawImage(media, drawX, drawY, drawWidth, drawHeight);
            } catch (e) {}

            ctx.restore();
        };

        const render = (now) => {
            win.requestAnimationFrame(render);
            if (now - lastDraw < 1000 / FPS) return;
            lastDraw = now;

            try {
                draw(now);
            } catch (e) {}
        };

        // Desenha o primeiro quadro antes de expose o stream ao Veriff.
        draw(0);
        win.requestAnimationFrame(render);

        const stream = canvas.captureStream(FPS);
        addSilentAudio(stream);

        const track = stream.getVideoTracks()[0];
        if (track) decorateTrack(track);

        active = { stream, canvas, media };
        return stream;
    }

    function getSource() {
        if (!loading) {
            const data = savedMedia();

            loading = data
                ? buildStream(data).catch((error) => {
                    console.warn('Veriff Natural Camera:', error);
                    return null;
                })
                : Promise.resolve(null);
        }

        return loading;
    }

    function deviceInfo(kind, deviceId, label) {
        return { deviceId, kind, label, groupId: GROUP };
    }

    function installOverrides() {
        const nav = win.navigator;

        if (!nav.mediaDevices) {
            try {
                Object.defineProperty(nav, 'mediaDevices', {
                    value: {},
                    configurable: true
                });
            } catch (e) {}
        }

        const mediaDevices = nav.mediaDevices;
        if (!mediaDevices) return;

        const nativeGet = mediaDevices.getUserMedia;
        const nativeEnumerate = mediaDevices.enumerateDevices;

        const fakeGet = async function (constraints) {
            const source = await getSource();

            if (!source) {
                if (typeof nativeGet === 'function') {
                    return nativeGet.call(this, constraints);
                }
                throw new DOMException('Permission denied', 'NotAllowedError');
            }

            const requested = constraints || { video: true };
            const tracks = [];

            if (requested.video !== false) {
                tracks.push(...source.getVideoTracks());
            }
            if (requested.audio) {
                tracks.push(...source.getAudioTracks());
            }
            if (!tracks.length) return source;

            try {
                return new win.MediaStream(tracks);
            } catch (e) {
                return source;
            }
        };

        const fakeEnumerate = async function () {
            const source = await getSource();

            if (!source && typeof nativeEnumerate === 'function') {
                return nativeEnumerate.call(this);
            }

            return [
                deviceInfo('videoinput', VIDEO_DEVICE, 'FaceTime HD Camera'),
                deviceInfo('audioinput', AUDIO_DEVICE, 'Default Microphone')
            ];
        };

        setMethod(mediaDevices, 'getUserMedia', fakeGet);
        setMethod(mediaDevices, 'enumerateDevices', fakeEnumerate);

        const proto = win.MediaDevices && win.MediaDevices.prototype;
        if (proto) {
            setMethod(proto, 'getUserMedia', fakeGet);
            setMethod(proto, 'enumerateDevices', fakeEnumerate);
        }

        const legacyGet = (constraints, success, error) => {
            fakeGet.call(mediaDevices, constraints).then(success).catch(error);
        };

        if (nav.getUserMedia) setMethod(nav, 'getUserMedia', legacyGet);
        if (nav.webkitGetUserMedia) {
            setMethod(nav, 'webkitGetUserMedia', legacyGet);
        }
    }

    function openFilePicker() {
        const doc = win.document;
        const input = doc.createElement('input');

        input.type = 'file';
        input.accept = 'image/*,video/*';
        input.style.cssText = 'display:none;';

        input.onchange = () => {
            const file = input.files && input.files[0];
            if (!file) return;

            const reader = new win.FileReader();

            reader.onload = () => {
                try {
                    if (!saveMedia(reader.result)) {
                        throw new Error('storage');
                    }
                    win.location.reload();
                } catch (e) {
                    win.alert(
                        'Não foi possível salvar a mídia. Tente um arquivo menor.'
                    );
                }
            };

            reader.onerror = () => {
                win.alert('Não foi possível ler o arquivo.');
            };

            reader.readAsDataURL(file);
        };

        (doc.body || doc.documentElement).appendChild(input);
        input.click();
    }

    function injectButton() {
        if (win.top !== win) return;

        const doc = win.document;
        if (doc.getElementById('veriff_natural_button')) return;

        const target = doc.body || doc.documentElement;
        if (!target) return;

        const button = doc.createElement('div');
        button.id = 'veriff_natural_button';
        button.textContent = '📷';
        button.title = 'Usar foto ou vídeo da galeria no Veriff';
        button.style.cssText =
            'position:fixed!important;right:20px!important;bottom:20px!important;width:48px!important;height:48px!important;border-radius:50%!important;background:rgba(0,0,0,.78)!important;color:#fff!important;font-size:24px!important;display:flex!important;align-items:center!important;justify-content:center!important;z-index:2147483647!important;cursor:pointer!important;border:2px solid rgba(255,255,255,.65)!important;box-shadow:0 4px 16px rgba(0,0,0,.4)!important;';

        button.onclick = (event) => {
            event.stopPropagation();
            openFilePicker();
        };

        target.appendChild(button);
    }

    installOverrides();

    if (win.document.readyState === 'loading') {
        win.document.addEventListener('DOMContentLoaded', injectButton, {
            once: true
        });
    } else {
        injectButton();
    }

    win.addEventListener('load', injectButton);
    win.setTimeout(injectButton, 1000);
    win.setTimeout(injectButton, 3000);
})();
