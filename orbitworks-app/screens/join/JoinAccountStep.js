import { useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, Linking } from "react-native";
import ConsentCheckbox, { consentTextStyle } from "../../components/join/ConsentCheckbox";
import { getJoinLinks } from "../../lib/pendingJoin";
import { validateEmail, validateFullName, validatePassword, EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH } from "../../lib/validators/joinSignup";
import { joinStyles as s } from "./joinStyles";

// Screen 1: name, email, password, and the two consents. Both boxes start
// unchecked and both are required. A box counts as checked only for the
// exact version that was on screen when it was ticked (see JoinStartScreen),
// so new consent text from the server un-ticks it.
// emailHint: extra line under Email (the invite flow: it must be the
// address the invite was sent to; the server checks it).
// emailLocked (Phase 5d): the invite filled in the email - it is shown
// read-only, since the invite only works for that address.
// nameLocked: same for the name the admin entered (the server writes that
// one, whatever the form sends).
export default function JoinAccountStep({ info, form, update, privacyChecked, biometricChecked, onToggleConsent, notice, emailError, onContinue, emailHint = null, emailLocked = false, nameLocked = false }) {
  const [errors, setErrors] = useState({});
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const appUrl = getJoinLinks()?.appUrl;
  const bothChecked = privacyChecked && biometricChecked;
  const shownEmailError = errors.email || emailError;

  const openPage = (p) => {
    if (appUrl) Linking.openURL(`${appUrl}${p}`).catch(() => {});
  };

  function next() {
    const name = validateFullName(form.fullName);
    const email = validateEmail(form.email);
    const password = validatePassword(form.password);
    const nextErrors = { fullName: name.error, email: email.error, password: password.error };
    setErrors(nextErrors);
    if (!name.ok || !email.ok || !password.ok || !bothChecked) return;
    onContinue();
  }

  return (
    <View>
      {notice ? (
        <View style={s.notice}>
          <Text style={s.noticeText}>{notice}</Text>
        </View>
      ) : null}

      <Text style={s.label}>Full name</Text>
      <TextInput
        style={[s.input, nameLocked && s.inputLocked, errors.fullName && s.inputError]}
        value={form.fullName}
        onChangeText={(t) => {
          if (!nameLocked) update({ fullName: t });
        }}
        editable={!nameLocked}
        accessibilityState={{ disabled: nameLocked }}
        accessibilityHint={nameLocked ? "Set by your invite. Can't be changed." : undefined}
        placeholder="First and last name"
        placeholderTextColor="#9ca3af"
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        maxLength={NAME_MAX_LENGTH}
        returnKeyType="next"
        onSubmitEditing={() => (emailLocked ? passwordRef : emailRef).current?.focus()}
      />
      {errors.fullName ? (
        <Text style={s.fieldError}>{errors.fullName}</Text>
      ) : nameLocked ? (
        <Text style={s.hint}>Your admin entered this name. Ask them if it needs a fix.</Text>
      ) : null}

      <Text style={s.label}>Email</Text>
      <TextInput
        ref={emailRef}
        style={[s.input, emailLocked && s.inputLocked, shownEmailError && s.inputError]}
        value={form.email}
        onChangeText={(t) => {
          if (!emailLocked) update({ email: t });
        }}
        editable={!emailLocked}
        accessibilityState={{ disabled: emailLocked }}
        accessibilityHint={emailLocked ? "Set by your invite. Can't be changed." : undefined}
        placeholder="you@example.com"
        placeholderTextColor="#9ca3af"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        maxLength={EMAIL_MAX_LENGTH}
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      {shownEmailError ? <Text style={s.fieldError}>{shownEmailError}</Text> : emailHint ? <Text style={s.hint}>{emailHint}</Text> : null}

      <Text style={s.label}>Password</Text>
      <TextInput
        ref={passwordRef}
        style={[s.input, errors.password && s.inputError]}
        value={form.password}
        onChangeText={(t) => update({ password: t })}
        placeholder="At least 8 characters"
        placeholderTextColor="#9ca3af"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        maxLength={PASSWORD_MAX_LENGTH}
      />
      {errors.password ? <Text style={s.fieldError}>{errors.password}</Text> : null}

      <View style={s.consentBox}>
        <ConsentCheckbox checked={privacyChecked} onToggle={() => onToggleConsent("privacy")}>
          <Text style={consentTextStyle}>
            I have read and agree to the{" "}
            <Text style={s.link} onPress={() => openPage("/privacy")}>
              Privacy Policy
            </Text>
            .
          </Text>
        </ConsentCheckbox>
      </View>

      <View style={s.consentBox}>
        <Text style={s.consentHeading}>Face check consent</Text>
        <Text style={s.consentBody}>{info.biometricConsentText}</Text>
        <Text style={[s.consentBody, { marginTop: 8 }]}>
          <Text style={s.link} onPress={() => openPage("/biometric-policy")}>
            Read the Biometric Data Policy
          </Text>
        </Text>
        <ConsentCheckbox checked={biometricChecked} onToggle={() => onToggleConsent("biometric")}>
          <Text style={consentTextStyle}>I agree to the face check consent above.</Text>
        </ConsentCheckbox>
      </View>

      <TouchableOpacity
        style={[s.primary, !bothChecked && s.primaryDisabled]}
        onPress={next}
        disabled={!bothChecked}
        accessibilityState={{ disabled: !bothChecked }}
      >
        <Text style={s.primaryText}>Continue</Text>
      </TouchableOpacity>
      {!bothChecked ? <Text style={[s.hint, { textAlign: "center" }]}>Check both boxes to continue.</Text> : null}
    </View>
  );
}
