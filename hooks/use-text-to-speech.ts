import { useState, useRef, useCallback } from 'react';

// Client-side cache for audio buffers
const clientAudioCache = new Map<string, AudioBuffer>();

// Simple hash function for cache keys
function hashText(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return hash.toString(36);
}

// Convert base64 PCM (big-endian, 16-bit signed) to AudioBuffer
// Gemini TTS returns audio/L16 which is network byte order (big-endian)
function pcmToAudioBuffer(
  pcmBase64: string, 
  sampleRate: number, 
  audioContext: AudioContext
): AudioBuffer {
  // Decode base64 to bytes
  const binaryString = atob(pcmBase64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  console.log('[v0] PCM data size:', bytes.length, 'bytes');
  console.log('[v0] First 10 bytes:', Array.from(bytes.slice(0, 10)));

  // Use DataView for proper endianness handling
  const dataView = new DataView(bytes.buffer);
  const numSamples = bytes.length / 2;
  const audioBuffer = audioContext.createBuffer(1, numSamples, sampleRate);
  const channelData = audioBuffer.getChannelData(0);

  for (let i = 0; i < numSamples; i++) {
    // Read as big-endian 16-bit signed integer (L16 = network byte order)
    const sample = dataView.getInt16(i * 2, false); // false = big-endian
    
    // Normalize to -1.0 to 1.0
    channelData[i] = sample / 32768.0;
  }

  console.log('[v0] Audio buffer created:', numSamples, 'samples at', sampleRate, 'Hz');
  console.log('[v0] First 5 samples:', Array.from(channelData.slice(0, 5)));

  return audioBuffer;
}

export function useTextToSpeech() {
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);

  const generateAndPlay = useCallback(async (text: string) => {
    try {
      setIsLoading(true);
      setError(null);

      // Stop any currently playing audio
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.stop();
        } catch {
          // Ignore errors if already stopped
        }
        sourceNodeRef.current = null;
      }

      // Create or reuse AudioContext
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContext();
      }

      const audioContext = audioContextRef.current;
      
      // Resume context if suspended (browser autoplay policy)
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      const cacheKey = hashText(text);
      let audioBuffer = clientAudioCache.get(cacheKey);

      // If not in client cache, fetch from API
      if (!audioBuffer) {
        const response = await fetch('/api/tts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text }),
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || 'Failed to generate speech');
        }

        const data = await response.json();
        
        if (!data.pcmBase64) {
          throw new Error('No audio data received');
        }

        // Convert PCM to AudioBuffer
        audioBuffer = pcmToAudioBuffer(data.pcmBase64, data.sampleRate, audioContext);

        // Store in client cache
        clientAudioCache.set(cacheKey, audioBuffer);
      }

      // Create and play source node
      const sourceNode = audioContext.createBufferSource();
      sourceNode.buffer = audioBuffer;
      sourceNode.connect(audioContext.destination);
      
      sourceNode.onended = () => {
        setIsPlaying(false);
        sourceNodeRef.current = null;
      };

      sourceNodeRef.current = sourceNode;
      sourceNode.start();
      setIsPlaying(true);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      setError(errorMessage);
      console.error('TTS error:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const stop = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.stop();
      } catch {
        // Ignore errors if already stopped
      }
      sourceNodeRef.current = null;
      setIsPlaying(false);
    }
  }, []);

  const pause = useCallback(() => {
    // Web Audio API doesn't support pause directly, so we stop
    stop();
  }, [stop]);

  const resume = useCallback(() => {
    // Can't resume with Web Audio API buffer sources
    // Would need to track position and recreate - not implemented
  }, []);

  return {
    isLoading,
    isPlaying,
    error,
    generateAndPlay,
    stop,
    pause,
    resume,
  };
}
