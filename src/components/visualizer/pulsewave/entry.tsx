import React from 'react';
import { defineVisualizer } from '../definition';
import VisualizerPulsewave from './VisualizerPulsewave';

// src/components/visualizer/pulsewave/entry.tsx
// Registers Pulsewave: audio-reactive karaoke line with a bottom spectrum rail.
export default defineVisualizer({
    mode: 'pulsewave',
    order: 60,
    labelKey: 'ui.visualizerPulsewave',
    labelFallback: '脉冲波',
    previewSeed: 'pulsewave',
    previewStartOffset: 0,
    tuningKind: 'none',
    render: props => <VisualizerPulsewave {...props} />,
});
