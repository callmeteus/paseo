import { forwardRef } from "react";
import { FormTextInput } from "@/components/ui/form-field";
import type { EditingTextInputHandle, EditingTextInputProps } from "@/components/ui/text-input";

export type AdaptiveTextInputProps = EditingTextInputProps & {
  initialValue?: string;
  resetKey?: string | number;
};

export const AdaptiveTextInput = forwardRef<EditingTextInputHandle, AdaptiveTextInputProps>(
  function AdaptiveTextInputInner(props, ref) {
    return <FormTextInput {...props} ref={ref} />;
  },
);
