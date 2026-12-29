import type { StyleProp, TextStyle } from "react-native";
import { View } from "react-native";
import { FormTextInput } from "@/components/ui/form-field";
import { settingsStyles } from "@/styles/settings";

interface SettingsTextAreaProps {
  accessibilityLabel: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  testID?: string;
  style?: StyleProp<TextStyle>;
}

export function SettingsTextArea({
  accessibilityLabel,
  value,
  onChangeText,
  placeholder,
  testID,
  style,
}: SettingsTextAreaProps) {
  return (
    <FormTextInput
      appearance="flush"
      multiline
      numberOfLines={4}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      initialValue={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      inputStyle={style}
    />
  );
}

export function SettingsTextAreaCard(props: SettingsTextAreaProps) {
  return (
    <View style={settingsStyles.card}>
      <SettingsTextArea {...props} />
    </View>
  );
}
