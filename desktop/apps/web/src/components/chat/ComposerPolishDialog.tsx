import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { getComposerPromptLengthValidationMessage } from "./composerSubmission";
import { keepsPolishReferences, polishCommandDraft, polishDraft } from "./composerPolish";

export function ComposerPolishDialog(props: {
  readonly draft: string;
  readonly onClose: () => void;
  readonly onApply: (draft: string) => boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState(props.draft);
  const [suggestion, setSuggestion] = useState(() => (draft.trim() ? polishDraft(draft) : null));
  const [changed, setChanged] = useState(false);
  const value = suggestion ?? draft;
  const error = changed
    ? gt`Your draft changed. Reopen Polish to use the latest text.`
    : (getComposerPromptLengthValidationMessage(value, m) ??
      (!keepsPolishReferences(props.draft, value)
        ? gt`Keep the original attachment and context references in place.`
        : polishCommandDraft(value) !== null
          ? gt`Remove the extra /polish command from your draft.`
          : null));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Polish prompt</T>
          </DialogTitle>
          <DialogDescription>
            <T>Clean up wording and separate requests on this device. Nothing is sent.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {suggestion !== null && (
            <details className="mb-3 text-sm text-muted-foreground">
              <summary className="cursor-pointer">
                <T>Original draft</T>
              </summary>
              <p className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words">{draft}</p>
            </details>
          )}
          <label className="flex flex-col gap-2 text-sm">
            {suggestion === null ? <T>Your draft</T> : <T>Review and edit</T>}
            <Textarea
              rows={5}
              value={value}
              placeholder={gt`What would you like to ask?`}
              onChange={(event) => {
                if (suggestion === null) setDraft(event.target.value);
                else setSuggestion(event.target.value);
              }}
            />
          </label>
          {error && (
            <p className="mt-2 text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
          {!error && suggestion === draft && (
            <p className="mt-2 text-xs text-muted-foreground">
              <T>No wording changes needed.</T>
            </p>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button type="button" variant="ghost" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          {suggestion !== null && (
            <Button type="button" variant="outline" onClick={() => setSuggestion(null)}>
              <T>Edit original</T>
            </Button>
          )}
          <Button
            type="button"
            disabled={error !== null || !value.trim()}
            onClick={() => {
              if (suggestion === null) setSuggestion(polishDraft(draft));
              else if (!props.onApply(suggestion)) setChanged(true);
            }}
          >
            {suggestion === null ? <T>Polish</T> : <T>Use draft</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
