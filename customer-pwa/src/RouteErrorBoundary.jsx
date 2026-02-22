import { Component } from 'react';
import { debug } from './debug.js';

/**
 * Catches errors in the session chunk (e.g. "Cannot access before initialization")
 * and shows a fallback with retry so the page isn't blank.
 */
export class RouteErrorBoundary extends Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    debug('ErrorBoundary', 'caught error', error?.message || error);
    return { hasError: true, error };
  }

  retry = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6 text-center">
          <p className="text-lg font-medium text-gray-900">Something went wrong</p>
          <p className="mt-2 text-sm text-gray-600">
            The menu couldn&apos;t load. Please try again.
          </p>
          <button
            type="button"
            onClick={this.retry}
            className="mt-6 rounded-xl bg-primary-600 px-6 py-3 text-sm font-medium text-white hover:bg-primary-700"
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
