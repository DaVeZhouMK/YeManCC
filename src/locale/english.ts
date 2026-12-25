// Plain module for development and non-Vite consumers. The production Vite
// loader exposes the same synchronous singleton, created only on first use.
import english from './en.json'

export function englishLabels(): Record<string, string> {
  return english
}
