//! Domain enums shared by the store, the index, and the IPC layer. Each maps to a TEXT column.

use serde::{Deserialize, Serialize};
use specta::Type;

macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($variant),+ }

        impl $name {
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            pub fn as_str(self) -> &'static str {
                match self { $($name::$variant => $text),+ }
            }

            pub fn parse(s: &str) -> Option<Self> {
                match s { $($text => Some($name::$variant),)+ _ => None }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

text_enum!(
    /// Which half of the library something belongs to (D-168). An image in a work always has its
    /// work's domain, so filters only look at the image.
    Domain { Architecture => "architecture", Art => "art" }
);

text_enum!(
    /// Whether a root's drive or share is reachable.
    RootStatus { Online => "online", Offline => "offline" }
);

text_enum!(
    /// How a root is watched.
    WatchMode { Events => "events", Polling => "polling", Paused => "paused" }
);

text_enum!(
    /// Status of one physical file.
    FileStatus {
        Ok => "ok",
        Missing => "missing",
        CloudOnly => "cloud_only",
        Unsupported => "unsupported",
        Error => "error",
        Pending => "pending",
    }
);

text_enum!(
    /// A work's status.
    ProjectStatus {
        Built => "built",
        Unbuilt => "unbuilt",
        Competition => "competition",
        UnderConstruction => "under_construction",
        Demolished => "demolished",
        Renovated => "renovated",
    }
);

text_enum!(
    /// A person's role on a work.
    CreditRole {
        Architect => "architect",
        DesignArchitect => "design_architect",
        AssociateArchitect => "associate_architect",
        ProjectArchitect => "project_architect",
        LandscapeArchitect => "landscape_architect",
        InteriorDesigner => "interior_designer",
        Artist => "artist",
        Designer => "designer",
        StructuralEngineer => "structural_engineer",
        ServicesEngineer => "services_engineer",
        FacadeEngineer => "facade_engineer",
        LightingDesigner => "lighting_designer",
        Contractor => "contractor",
        Client => "client",
        Collaborator => "collaborator",
        Other => "other",
    }
);

impl CreditRole {
    /// The roles that say who a work is by: its architects, artists, and designers. These people
    /// show under "Architects and artists" and give a card its byline.
    pub const AUTHORS: &'static [CreditRole] = &[
        Self::Architect,
        Self::DesignArchitect,
        Self::AssociateArchitect,
        Self::ProjectArchitect,
        Self::LandscapeArchitect,
        Self::InteriorDesigner,
        Self::Artist,
        Self::Designer,
    ];

    pub fn is_author(self) -> bool {
        Self::AUTHORS.contains(&self)
    }
}

/// The kind a work has when nothing says otherwise.
pub const DEFAULT_WORK_KIND: &str = "building";
/// The same for a work of art.
pub const DEFAULT_ART_KIND: &str = "artwork";

/// [`work_kind`], with the default of the domain the work is in.
pub fn work_kind_in(domain: Domain, input: Option<&str>) -> String {
    match (domain, input.map(str::trim).filter(|k| !k.is_empty())) {
        (Domain::Art, None) => DEFAULT_ART_KIND.to_owned(),
        (_, kind) => work_kind(kind),
    }
}

/// What a work is: a building, or something that is not one (a folly, an installation, a
/// sculpture). Free text, so any kind can be used; kept lowercase with single spaces so
/// "Sculpture" and "sculpture " are one kind. Empty gives the default.
pub fn work_kind(input: Option<&str>) -> String {
    let kind = input
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let kind: String = kind.chars().take(40).collect();
    if kind.is_empty() {
        DEFAULT_WORK_KIND.to_owned()
    } else {
        kind
    }
}

text_enum!(
    /// A person's role on an image.
    AssetCreditRole {
        Photographer => "photographer",
        DrawingAuthor => "drawing_author",
        Source => "source",
    }
);

text_enum!(
    PersonKind { Person => "person", Firm => "firm" }
);

text_enum!(
    Profession { Architect => "architect", Photographer => "photographer" }
);

text_enum!(
    /// What a facet's tags can be applied to.
    AppliesTo { Asset => "asset", Region => "region", Project => "project", Any => "any" }
);

text_enum!(
    /// Where an asset tag came from.
    TagSource { Manual => "manual", FolderRule => "folder_rule", XmpImport => "xmp_import" }
);

text_enum!(
    RegionShape { Rect => "rect", Polygon => "polygon" }
);

text_enum!(
    CollectionKind { Manual => "manual", Smart => "smart" }
);

text_enum!(
    ExclusionReason { RemovedByUser => "removed_by_user", Rule => "rule" }
);

text_enum!(
    CacheKind { Thumb => "thumb", Preview => "preview", Crop => "crop", Piece => "piece" }
);

text_enum!(
    JobKind {
        Scan => "scan",
        Thumbnails => "thumbnails",
        Hashes => "hashes",
        Relink => "relink",
        Rebuild => "rebuild",
        Import => "import",
        Identify => "identify",
    }
);

text_enum!(
    JobStatus {
        Queued => "queued",
        Running => "running",
        Paused => "paused",
        Done => "done",
        Failed => "failed",
        Cancelled => "cancelled",
    }
);

text_enum!(
    /// The unit a drawing's lengths are shown in (D-142).
    LengthUnit {
        Mm => "mm",
        Cm => "cm",
        M => "m",
        In => "in",
        Ft => "ft",
    }
);

/// A drawing's scale (D-142), set once from a length the user knows: a line `px` image pixels
/// long (in the oriented image) is `meters` long. Lengths are shown in `unit`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DrawingScale {
    pub px: f64,
    pub meters: f64,
    pub unit: LengthUnit,
}

impl DrawingScale {
    /// Both numbers finite and above zero.
    pub fn is_valid(&self) -> bool {
        self.px.is_finite() && self.px > 0.0 && self.meters.is_finite() && self.meters > 0.0
    }
}

/// Orientation class of an image, from its oriented width and height.
pub fn orientation_class(width: u32, height: u32) -> crate::query::Orientation {
    use crate::query::Orientation;
    if width == 0 || height == 0 {
        return Orientation::Landscape;
    }
    let ar = width as f64 / height as f64;
    if ar >= 2.0 {
        Orientation::Panorama
    } else if (ar - 1.0).abs() <= 0.05 {
        Orientation::Square
    } else if ar > 1.0 {
        Orientation::Landscape
    } else {
        Orientation::Portrait
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::Orientation;

    #[test]
    fn text_round_trip() {
        for s in FileStatus::ALL {
            assert_eq!(FileStatus::parse(s.as_str()), Some(*s));
        }
        assert_eq!(
            ProjectStatus::parse("under_construction"),
            Some(ProjectStatus::UnderConstruction)
        );
        assert_eq!(ProjectStatus::parse("nope"), None);
    }

    #[test]
    fn work_kinds_are_one_spelling() {
        assert_eq!(work_kind(None), "building");
        assert_eq!(work_kind(Some("  ")), "building");
        assert_eq!(work_kind(Some("Sculpture ")), "sculpture");
        assert_eq!(work_kind(Some("Land   Art")), "land art");
        assert_eq!(work_kind_in(Domain::Art, Some(" ")), "artwork");
        assert_eq!(work_kind_in(Domain::Art, Some("Painting")), "painting");
        assert_eq!(work_kind_in(Domain::Architecture, None), "building");
    }

    #[test]
    fn artists_and_designers_are_authors() {
        assert!(CreditRole::Artist.is_author());
        assert!(CreditRole::Designer.is_author());
        assert!(CreditRole::Architect.is_author());
        assert!(!CreditRole::Contractor.is_author());
    }

    #[test]
    fn orientation_classes() {
        assert_eq!(orientation_class(4000, 1000), Orientation::Panorama);
        assert_eq!(orientation_class(1000, 1000), Orientation::Square);
        assert_eq!(orientation_class(1020, 1000), Orientation::Square);
        assert_eq!(orientation_class(1500, 1000), Orientation::Landscape);
        assert_eq!(orientation_class(1000, 1500), Orientation::Portrait);
    }
}
