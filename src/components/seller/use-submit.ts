"use client";
import { useActionState, useTransition, type FormEvent } from "react";

/**
 * Like useActionState, but submitting does NOT reset the form. React 19 clears a <form action> after the action finishes, which would wipe
 * everything a seller typed when validation fails (or the file they chose between "check" and "import"). Dispatching inside a transition
 * keeps the fields as they are. The submitter's name/value is included, as with a normal submit.
 */
type Act<S> = (prev: S, fd: FormData) => Promise<S>;
export function useSubmit<S extends object>(action: Act<S>, initial: S) {
  const [state, dispatch, pending] = useActionState(action as unknown as Act<Awaited<S>>, initial as Awaited<S>) as unknown as [S, (fd: FormData) => void, boolean];
  const [, start] = useTransition();
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    start(() => { dispatch(fd); });
  };
  return [state, onSubmit, pending] as const;
}
