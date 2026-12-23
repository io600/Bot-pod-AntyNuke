import { ButtonStyle, ComponentType, MessageFlags, SeparatorSpacingSize } from 'discord-api-types/v10';

const KOLOR = 0x57abff;

export const tekst = (content) => ({ type: ComponentType.TextDisplay, content });

export const kreska = () => ({
  type: ComponentType.Separator,
  divider: true,
  spacing: SeparatorSpacingSize.Small,
});

export const rzad = (...components) => ({ type: ComponentType.ActionRow, components });

export const przycisk = (custom_id, label, style = ButtonStyle.Secondary) => ({
  type: ComponentType.Button,
  custom_id,
  label,
  style,
});

export const wiadomosc = (components, podpis) => ({
  flags: MessageFlags.IsComponentsV2,
  allowed_mentions: { parse: [] },
  components: [
    {
      type: ComponentType.Container,
      accent_color: KOLOR,
      components: podpis ? [...components, kreska(), tekst(`-# ${podpis}`)] : components,
    },
  ],
});
