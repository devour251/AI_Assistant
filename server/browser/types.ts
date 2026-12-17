export type ElementCategory =
  | 'field'
  | 'button'
  | 'link'
  | 'dropdown'
  | 'checkbox'
  | 'radio';

export interface DropdownOptionInfo {
  value: string;
  label: string;
  selected?: boolean;
}

export interface BrowserElementDescriptor {
  elementId: string;
  category: ElementCategory;
  tagName: string;
  controlType: string;
  label: string;
  placeholder?: string;
  name?: string;
  id?: string;
  ariaLabel?: string;
  ariaDescription?: string;
  role?: string;
  required: boolean;
  disabled: boolean;
  visible: boolean;
  pattern?: string;
  maxLength?: number;
  checked?: boolean;
  selectedText?: string;
  currentValue?: string;
  validationMessage?: string;
  options?: DropdownOptionInfo[];
  href?: string;
  frameUrl: string;
  inShadowDom: boolean;
  accept?: string;
  maxBytes?: number;
  groupLabel?: string;
}

export interface SecurityBlockerSignal {
  kind: 'password' | 'otp' | 'captcha' | 'payment' | 'login';
  reason: string;
}

export interface PageInspectionSnapshot {
  url: string;
  title: string;
  headings: string[];
  validationAlerts: string[];
  blockers: SecurityBlockerSignal[];
  elements: BrowserElementDescriptor[];
  fields: BrowserElementDescriptor[];
  buttons: BrowserElementDescriptor[];
  links: BrowserElementDescriptor[];
  counts: {
    totalElements: number;
    fields: number;
    buttons: number;
    links: number;
    dropdowns: number;
    checkboxes: number;
    radios: number;
  };
  accessibilitySummary?: string;
  inspectedAt: string;
}

export interface BrowserSessionStatus {
  open: boolean;
  url: string | null;
  title: string | null;
  runtime: 'chromium' | 'msedge' | 'chrome';
  lastSnapshot: PageInspectionSnapshot | null;
}
