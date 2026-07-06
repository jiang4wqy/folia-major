import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence, MotionValue, useMotionValueEvent, useSpring, useTransform } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Line, Theme } from '../../../types';
import { getLineRenderEndTime, getLineRenderHints } from '../../../utils/lyrics/renderHints';
import { type VisualizerSharedProps } from '../definition';
import { useVisualizerRuntime } from '../runtime';
import { colorWithAlpha } from '../colorMix';
import VisualizerShell from '../VisualizerShell';
import VisualizerSubtitleOverlay from '../VisualizerSubtitleOverlay';
import SpectrumBars from './SpectrumBars';

// src/components/visualizer/pulsewave/VisualizerPulsewave.tsx
// Pulsewave visualizer: one centered karaoke line with waiting/active/passed word
// states, an audio-power driven radial glow behind the text, and a bottom spectrum rail.

type VisualizerPulsewaveProps = VisualizerSharedProps;

interface WordLike {
    text: string;
    startTime: number;
    endTime: number;
}

// Word activation drives spring pops, so the timing handler lives on the MotionValue
// side and only commits discrete index changes into React state (see visualizer README).
const findActiveWordIndex = (words: WordLike[], time: number, instantReveal: boolean, lineStartTime: number): number => {
    if (instantReveal) {
        return time >= lineStartTime ? words.length - 1 : -1;
    }

    let next = -1;
    for (let i = 0; i < words.length; i += 1) {
        if (time >= words[i].startTime) {
            next = i;
        } else {
            break;
        }
    }
    return next;
};

// Decide whether a rendered space belongs after each word by walking fullText,
// so Latin scripts keep their gaps while CJK pseudo-words stay flush.
const buildWordSeparators = (fullText: string, words: WordLike[]): boolean[] => {
    const separators = words.map(() => false);
    let cursor = 0;

    for (let i = 0; i < words.length; i += 1) {
        const raw = words[i].text;
        if (/\s$/.test(raw)) {
            separators[i] = true;
        }

        const trimmed = raw.trim();
        if (!trimmed) {
            continue;
        }

        const index = fullText.indexOf(trimmed, cursor);
        if (index === -1) {
            continue;
        }

        cursor = index + trimmed.length;
        if (i < words.length - 1 && /\s/.test(fullText.charAt(cursor))) {
            separators[i] = true;
        }
    }

    return separators;
};

interface PulseLineProps {
    line: Line;
    currentTime: MotionValue<number>;
    theme: Theme;
    isDaylight: boolean;
    fontSize: string;
}

const PulseLine: React.FC<PulseLineProps> = ({ line, currentTime, theme, isDaylight, fontSize }) => {
    const accent = theme.accentColor || theme.primaryColor;

    const words = useMemo<WordLike[]>(() => (
        line.words.length > 0
            ? line.words
            : [{ text: line.fullText, startTime: line.startTime, endTime: line.endTime }]
    ), [line]);

    const separators = useMemo(() => buildWordSeparators(line.fullText, words), [line.fullText, words]);
    const instantReveal = useMemo(() => getLineRenderHints(line)?.wordRevealMode === 'instant', [line]);

    const [activeWordIndex, setActiveWordIndex] = useState(() => (
        findActiveWordIndex(words, currentTime.get(), instantReveal, line.startTime)
    ));

    useMotionValueEvent(currentTime, 'change', latest => {
        const next = findActiveWordIndex(words, latest, instantReveal, line.startTime);
        setActiveWordIndex(prev => (prev === next ? prev : next));
    });

    const wordStates = useMemo(() => ({
        waiting: {
            opacity: 0.32,
            scale: 1,
            filter: 'blur(1.5px)',
            color: theme.primaryColor,
            textShadow: `0 0 0px ${colorWithAlpha(accent, 0)}`,
            transition: { duration: 0.3 },
        },
        active: {
            opacity: 1,
            scale: 1.07,
            filter: 'blur(0px)',
            color: accent,
            textShadow: `0 0 24px ${colorWithAlpha(accent, isDaylight ? 0.38 : 0.6)}`,
            transition: { type: 'spring' as const, stiffness: 420, damping: 26 },
        },
        passed: {
            opacity: 0.68,
            scale: 1,
            filter: 'blur(0px)',
            color: theme.primaryColor,
            textShadow: `0 0 0px ${colorWithAlpha(accent, 0)}`,
            transition: { duration: 0.35 },
        },
    }), [accent, isDaylight, theme.primaryColor]);

    return (
        <div
            className="text-center"
            style={{
                fontSize,
                lineHeight: 1.35,
                fontWeight: 600,
                letterSpacing: '0.02em',
                maxWidth: '85vw',
                fontFamily: 'inherit',
            }}
        >
            {words.map((word, index) => {
                const status = index < activeWordIndex ? 'passed' : index === activeWordIndex ? 'active' : 'waiting';
                const displayText = word.text.trim();

                return (
                    <React.Fragment key={`${index}-${word.text}`}>
                        <motion.span
                            className="inline-block will-change-transform"
                            initial={wordStates.waiting}
                            animate={wordStates[status]}
                        >
                            {displayText || ' '}
                        </motion.span>
                        {separators[index] ? <span>{' '}</span> : null}
                    </React.Fragment>
                );
            })}
        </div>
    );
};

const VisualizerPulsewave: React.FC<VisualizerPulsewaveProps> = (props) => {
    const {
        currentTime,
        currentLineIndex,
        lines,
        theme,
        isDaylight = false,
        audioPower,
        audioBands,
        showText = true,
        songTitle = null,
        staticMode = false,
        isPreviewMode = false,
        lyricsFontScale = 1,
        subtitleOverlayOpacity,
        isPlayerChromeHidden = false,
        hideTranslationSubtitle = false,
        showSubtitleTranslation = true,
    } = props;
    const { t } = useTranslation();

    const { activeLine, recentCompletedLine, nextLines } = useVisualizerRuntime({
        currentTime,
        currentLineIndex,
        lines,
        getLineEndTime: getLineRenderEndTime,
    });

    const accent = theme.accentColor || theme.primaryColor;

    // Audio-reactive halo: derived MotionValues write straight to style, so the
    // per-frame band updates never enter the React render loop.
    const glowOpacity = useSpring(
        useTransform(audioPower, [0, 255], [0.1, isDaylight ? 0.3 : 0.45]),
        { stiffness: 60, damping: 20 },
    );
    const glowScale = useSpring(
        useTransform(audioBands.bass, [0, 255], [0.92, 1.14]),
        { stiffness: 90, damping: 18 },
    );

    const lineTransitionMode = (activeLine && getLineRenderHints(activeLine)?.lineTransitionMode) || 'normal';
    const enterDuration = lineTransitionMode === 'none' ? 0 : lineTransitionMode === 'fast' ? 0.25 : 0.5;
    const exitDuration = lineTransitionMode === 'none' ? 0 : lineTransitionMode === 'fast' ? 0.2 : 0.45;

    const lineFontSize = `clamp(${(2.2 * lyricsFontScale).toFixed(3)}rem, ${(5 * lyricsFontScale).toFixed(3)}vw, ${(4 * lyricsFontScale).toFixed(3)}rem)`;
    const translationFontSize = `clamp(${(1.125 * lyricsFontScale).toFixed(3)}rem, ${(2.6 * lyricsFontScale).toFixed(3)}vw, ${(1.25 * lyricsFontScale).toFixed(3)}rem)`;
    const upcomingFontSize = `clamp(${(0.875 * lyricsFontScale).toFixed(3)}rem, ${(2 * lyricsFontScale).toFixed(3)}vw, ${(1 * lyricsFontScale).toFixed(3)}rem)`;

    return (
        <VisualizerShell
            theme={theme}
            audioPower={audioPower}
            audioBands={audioBands}
            sharedProps={props}
        >
            <div className="relative z-10 w-full h-[70vh] flex items-center justify-center p-8 pointer-events-none">
                <motion.div
                    className="absolute rounded-full pointer-events-none"
                    style={{
                        width: 'min(70vw, 44rem)',
                        height: 'min(70vw, 44rem)',
                        opacity: glowOpacity,
                        scale: glowScale,
                        background: `radial-gradient(circle, ${colorWithAlpha(accent, 0.5)} 0%, transparent 70%)`,
                        filter: 'blur(40px)',
                        willChange: 'transform, opacity',
                    }}
                />

                <AnimatePresence mode="popLayout">
                    {showText && activeLine ? (
                        <motion.div
                            key={`pulse-${activeLine.startTime}`}
                            initial={{ opacity: 0, y: 36 }}
                            animate={{ opacity: 1, y: 0, transition: { duration: enterDuration, ease: [0.25, 0.46, 0.45, 0.94] } }}
                            exit={{ opacity: 0, y: -44, transition: { duration: exitDuration, ease: 'easeInOut' } }}
                        >
                            <PulseLine
                                line={activeLine}
                                currentTime={currentTime}
                                theme={theme}
                                isDaylight={isDaylight}
                                fontSize={lineFontSize}
                            />
                        </motion.div>
                    ) : showText && !activeLine ? (
                        <motion.div
                            key="pulse-empty"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="text-2xl opacity-50 absolute"
                            style={{ color: theme.secondaryColor }}
                        >
                            {songTitle ?? t('ui.waitingForMusic')}
                        </motion.div>
                    ) : null}
                </AnimatePresence>
            </div>

            <div className="absolute inset-x-0 bottom-0 z-0 h-24 px-[8vw] pointer-events-none opacity-80">
                <SpectrumBars
                    audioPower={audioPower}
                    audioBands={audioBands}
                    theme={theme}
                    staticMode={staticMode}
                    isPreviewMode={isPreviewMode}
                />
            </div>

            <VisualizerSubtitleOverlay
                showText={showText}
                activeLine={activeLine}
                recentCompletedLine={recentCompletedLine}
                nextLines={nextLines}
                theme={theme}
                translationFontSize={translationFontSize}
                upcomingFontSize={upcomingFontSize}
                subtitleOverlayOpacity={subtitleOverlayOpacity}
                isPlayerChromeHidden={isPlayerChromeHidden}
                hideTranslationSubtitle={hideTranslationSubtitle}
                showSubtitleTranslation={showSubtitleTranslation}
            />
        </VisualizerShell>
    );
};

export default VisualizerPulsewave;
