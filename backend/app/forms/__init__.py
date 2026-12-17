from app.forms.catalog import SUPPORTED_PORTALS, identify_supported_portal
from app.forms.explainer import describe_pattern_rule, explain_form_field_descriptor
from app.forms.mapper import (
    extract_initial_user_facts_from_instruction,
    group_inspectable_fields,
    infer_canonical_key,
    map_form_fields_to_available_info,
)
from app.forms.types import (
    ApplicationReviewSummary,
    FieldMappingCandidate,
    ProvidedUserFact,
    ReviewFieldItem,
    SupportedPortalEntry,
)
from app.forms.validator import validate_current_page_snapshot, validate_value_for_field

__all__ = [
    "SUPPORTED_PORTALS",
    "identify_supported_portal",
    "describe_pattern_rule",
    "explain_form_field_descriptor",
    "extract_initial_user_facts_from_instruction",
    "group_inspectable_fields",
    "infer_canonical_key",
    "map_form_fields_to_available_info",
    "ApplicationReviewSummary",
    "FieldMappingCandidate",
    "ProvidedUserFact",
    "ReviewFieldItem",
    "SupportedPortalEntry",
    "validate_current_page_snapshot",
    "validate_value_for_field",
]
