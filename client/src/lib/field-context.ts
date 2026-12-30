import { createContext, useContext } from "react";

/** What the shared form box (components/maal/form/Field) tells the control inside it. */
export type FieldContextValue = {
  id?: string;
  describedBy?: string;
  invalid?: boolean;
  /** Called on every keystroke: true when characters other than numbers were left out. */
  flagNumbersOnly: (left: boolean) => void;
};

export const FieldContext = createContext<FieldContextValue>({ flagNumbersOnly: () => {} });
export const useField = () => useContext(FieldContext);
