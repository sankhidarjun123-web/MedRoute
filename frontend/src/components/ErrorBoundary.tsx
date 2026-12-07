import { Component, type ReactNode } from 'react'

import { Button } from './ui/Button'

interface ErrorBoundaryProps {
  /** What failed, in a few words: "the evidence report", "the map". */
  what: string
  children: ReactNode
}

interface ErrorBoundaryState {
  failed: boolean
}

/**
 * Contains a crash to the part of the screen it happened in.
 *
 * Without this, one unexpected value anywhere would blank the whole dashboard,
 * including the dispatch screen someone is in the middle of using.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true }
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="m-5 max-w-[34rem] rounded-control border border-line bg-surface p-5">
        <p className="text-base font-bold">Something went wrong showing {this.props.what}.</p>
        <p className="mt-1 text-sm text-ink-2">
          The rest of the dashboard is still working. Try again; if it keeps happening, reload the page.
        </p>
        <Button className="mt-3" onClick={() => this.setState({ failed: false })}>
          Try again
        </Button>
      </div>
    )
  }
}
