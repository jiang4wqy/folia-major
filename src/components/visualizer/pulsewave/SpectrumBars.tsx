import React, { useEffect, useRef } from 'react';
import type { AudioBands, Theme } from '../../../types';
import { colorWithAlpha } from '../colorMix';

// src/components/visualizer/pulsewave/SpectrumBars.tsx
// Bottom spectrum rail for Pulsewave. Canvas runs its own rAF loop so bar motion
// never touches the React render cycle. Spectrum sampling is adapted from
// monet/AudioOverlay.tsx (log-mapped raw FFT with a 5-band fallback profile).
interface SpectrumBarsProps {
    audioPower: AudioBands['bass'];
    audioBands: AudioBands;
    theme: Theme;
    staticMode?: boolean;
    isPreviewMode?: boolean;
}

const BAR_COUNT = 48;
const MIN_RAW_SPECTRUM_BIN = 6;

const buildSpectrumAnchors = (bands: number[]) => {
    const [bass, lowMid, mid, vocal, treble] = bands;
    return [
        bass * 1.08,
        bass * 0.96,
        bass * 0.74 + lowMid * 0.26,
        lowMid,
        lowMid * 0.58 + mid * 0.42,
        mid,
        mid * 0.42 + vocal * 0.58,
        vocal,
        vocal * 0.48 + treble * 0.52,
        treble,
        treble * 0.82,
    ].map(value => Math.max(0, Math.min(1, value)));
};

const sampleSpectrumProfile = (bands: number[], normalizedIndex: number) => {
    const clampedIndex = Math.max(0, Math.min(1, normalizedIndex));
    const anchors = buildSpectrumAnchors(bands);
    const logIndex = Math.log10(1 + clampedIndex * 9);
    const scaledIndex = logIndex * (anchors.length - 1);
    const lowerIndex = Math.floor(scaledIndex);
    const upperIndex = Math.min(lowerIndex + 1, anchors.length - 1);
    const interpolation = scaledIndex - lowerIndex;
    const lowerValue = anchors[lowerIndex] ?? 0;
    const upperValue = anchors[upperIndex] ?? lowerValue;
    return Math.max(0, Math.min(1, lowerValue + (upperValue - lowerValue) * interpolation));
};

const sampleRawSpectrumProfile = (rawSpectrum: Uint8Array, normalizedIndex: number) => {
    if (rawSpectrum.length <= MIN_RAW_SPECTRUM_BIN) {
        return 0;
    }

    const clampedIndex = Math.max(0, Math.min(1, normalizedIndex));
    const usableBinCount = Math.max(1, rawSpectrum.length - MIN_RAW_SPECTRUM_BIN);
    const mappedIndex = Math.expm1(clampedIndex * Math.log(usableBinCount + 1));
    const centerIndex = MIN_RAW_SPECTRUM_BIN + mappedIndex;
    const edgeSoftness = 1 - Math.abs(clampedIndex - 0.5) * 2;
    const windowRadius = Math.max(1, Math.round(5 - edgeSoftness * 3));
    const start = Math.max(MIN_RAW_SPECTRUM_BIN, Math.floor(centerIndex - windowRadius));
    const end = Math.min(rawSpectrum.length - 1, Math.ceil(centerIndex + windowRadius));

    let weightedSum = 0;
    let weightTotal = 0;
    for (let index = start; index <= end; index += 1) {
        const distance = Math.abs(index - centerIndex);
        const weight = Math.max(0.1, 1 - distance / (windowRadius + 1));
        weightedSum += rawSpectrum[index] * weight;
        weightTotal += weight;
    }

    const averaged = weightTotal > 0 ? weightedSum / weightTotal : 0;
    const noiseFloor = 16 + (1 - clampedIndex) * 12;
    const normalized = Math.max(0, Math.min(1, (averaged - noiseFloor) / (255 - noiseFloor)));
    const power = 1.8 + (1 - clampedIndex) * 0.4;
    const processed = Math.pow(normalized, power);
    const lowFrequencyCompensation = 0.52 + clampedIndex * 0.62;
    const presenceLift = 0.92 + Math.sqrt(clampedIndex) * 0.14;
    return Math.max(0, Math.min(1, processed * lowFrequencyCompensation * presenceLift));
};

const drawBars = (
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    theme: Theme,
    sampleBar: (normalizedIndex: number) => number,
    energy: number,
) => {
    context.clearRect(0, 0, width, height);
    const gradient = context.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, colorWithAlpha(theme.accentColor || theme.primaryColor, 0.55));
    gradient.addColorStop(0.5, colorWithAlpha(theme.primaryColor, 0.92));
    gradient.addColorStop(1, colorWithAlpha(theme.accentColor || theme.primaryColor, 0.55));
    context.fillStyle = gradient;

    const gap = width / BAR_COUNT;
    const barWidth = Math.max(1.5, gap * 0.42);
    for (let index = 0; index < BAR_COUNT; index += 1) {
        const spectrumIndex = index / (BAR_COUNT - 1);
        const envelope = Math.sin(spectrumIndex * Math.PI);
        const value = sampleBar(spectrumIndex);
        const barHeight = Math.max(2, height * (0.03 + (energy * 0.05 + value * 0.85) * envelope));
        const x = index * gap + (gap - barWidth) / 2;
        const radius = Math.min(barWidth / 2, 3);
        const y = height - barHeight;
        context.beginPath();
        context.roundRect(x, y, barWidth, barHeight, [radius, radius, 0, 0]);
        context.fill();
    }
};

const SpectrumBars: React.FC<SpectrumBarsProps> = ({
    audioPower,
    audioBands,
    theme,
    staticMode = false,
    isPreviewMode = false,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }

        const context = canvas.getContext('2d');
        if (!context) {
            return;
        }

        let frameId = 0;
        let canvasWidth = 0;
        let canvasHeight = 0;

        const resizeCanvas = () => {
            const rect = canvas.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            const nextWidth = Math.max(1, Math.floor(rect.width * dpr));
            const nextHeight = Math.max(1, Math.floor(rect.height * dpr));
            canvasWidth = rect.width;
            canvasHeight = rect.height;
            if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
                canvas.width = nextWidth;
                canvas.height = nextHeight;
            }
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
        };

        const drawStatic = () => {
            if (canvasWidth <= 0 || canvasHeight <= 0) {
                return;
            }
            drawBars(
                context,
                canvasWidth,
                canvasHeight,
                theme,
                normalizedIndex => 0.12 + (Math.sin(normalizedIndex * BAR_COUNT * 0.35) * 0.5 + 0.5) * 0.42,
                0.2,
            );
        };

        const draw = () => {
            if (canvasWidth <= 0 || canvasHeight <= 0) {
                return;
            }

            const bands = [
                audioBands.bass.get() / 255,
                audioBands.lowMid.get() / 255,
                audioBands.mid.get() / 255,
                audioBands.vocal.get() / 255,
                audioBands.treble.get() / 255,
            ];
            const rawSpectrum = audioBands.spectrum?.get() ?? new Uint8Array(0);
            const hasRawSpectrum = rawSpectrum.length > MIN_RAW_SPECTRUM_BIN;
            const energy = Math.min(1, Math.max(0, audioPower.get() / 255));
            drawBars(
                context,
                canvasWidth,
                canvasHeight,
                theme,
                normalizedIndex => (hasRawSpectrum
                    ? sampleRawSpectrumProfile(rawSpectrum, normalizedIndex)
                    : sampleSpectrumProfile(bands, normalizedIndex)),
                energy,
            );
        };

        const handleResize = () => {
            resizeCanvas();
            if (staticMode) {
                drawStatic();
            }
        };

        resizeCanvas();
        window.addEventListener('resize', handleResize);

        if (staticMode) {
            drawStatic();
            return () => window.removeEventListener('resize', handleResize);
        }

        const loop = () => {
            draw();
            frameId = window.requestAnimationFrame(loop);
        };

        loop();
        return () => {
            window.cancelAnimationFrame(frameId);
            window.removeEventListener('resize', handleResize);
        };
    }, [audioBands, audioPower, staticMode, theme]);

    return <canvas ref={canvasRef} className="h-full w-full" />;
};

export default SpectrumBars;
