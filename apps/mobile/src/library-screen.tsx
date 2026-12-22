import {
  AudioLines,
  BookOpen,
  CalendarDays,
  Clapperboard,
  FileText,
  Folder,
  Globe,
  Image as ImageIcon,
  Mail,
  Plus,
  Search,
  X,
} from "lucide-react-native";
import { useMemo, useState } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import { t, useLanguage } from "./i18n";
import { BrowserScreen, FilesScreen } from "./screens";
import { SpacesScreen } from "./spaces";
import { useTheme } from "./theme";
import { Button, Card, s } from "./ui";
import { useWorkspace } from "./workspace";

export type LibraryCategory = "spaces" | "documents" | "images" | "videos" | "podcasts" | "system";

const noFocusRing =
  Platform.OS === "web" ? ({ outlineStyle: "none" } as unknown as TextStyle) : undefined;

const fileItems: Array<{ id: LibraryCategory; label: string; icon: typeof Globe }> = [
  { id: "spaces", label: "Spaces", icon: Globe },
  { id: "documents", label: "Documents", icon: FileText },
];

const mediaItems: Array<{ id: LibraryCategory; label: string; icon: typeof ImageIcon }> = [
  { id: "images", label: "Images", icon: ImageIcon },
  { id: "videos", label: "Videos", icon: Clapperboard },
  { id: "podcasts", label: "Podcasts", icon: AudioLines },
];

const categoryTitles: Record<LibraryCategory, string> = {
  spaces: "Spaces",
  documents: "Documents",
  images: "Images",
  videos: "Videos",
  podcasts: "Podcasts",
  system: "System files",
};

/**
 * Muse-style 2-pane desktop Library (资源库) screen.
 * Replaces the legacy OpenFuse "Apps" settings dump on desktop; settings/connectors live in SettingsModal.
 */
export function LibraryScreen({
  initialCategory = "images",
}: {
  initialCategory?: LibraryCategory;
}) {
  useLanguage();
  const theme = useTheme();
  const { workspace, api, navigate, open } = useWorkspace();
  const [category, setCategory] = useState<LibraryCategory>(initialCategory);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [mediaNoticeOpen, setMediaNoticeOpen] = useState(false);

  const q = query.trim().toLowerCase();

  const imageFiles = useMemo(
    () =>
      workspace.files.filter(
        (file) => file.mimeType.startsWith("image/") && (!q || file.name.toLowerCase().includes(q)),
      ),
    [q, workspace.files],
  );

  function NavItem({
    id,
    label,
    icon: Icon,
  }: {
    id: LibraryCategory;
    label: string;
    icon: typeof Globe;
  }) {
    const active = category === id;
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        onPress={() => setCategory(id)}
        style={({ pressed }) => ({
          height: 36,
          borderRadius: 10,
          paddingHorizontal: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          backgroundColor: active ? theme.active : pressed ? theme.hover : "transparent",
        })}
      >
        <Icon size={16} strokeWidth={active ? 2 : 1.75} color={active ? theme.text : theme.muted} />
        <Text
          numberOfLines={1}
          style={{
            fontSize: 13.5,
            fontWeight: active ? "600" : "500",
            color: active ? theme.text : theme.muted,
          }}
        >
          {t(label)}
        </Text>
      </Pressable>
    );
  }

  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: theme.canvas }}>
      <View
        style={{
          width: 224,
          backgroundColor: theme.surface,
          borderRightWidth: 1,
          borderRightColor: theme.line,
          paddingHorizontal: 14,
          paddingTop: 14,
          paddingBottom: 14,
          justifyContent: "space-between",
        }}
      >
        <View style={{ gap: 18 }}>
          <View
            style={{
              height: 36,
              borderRadius: 18,
              borderWidth: 1.5,
              borderColor: focused ? "#4A9EF5" : theme.inputBorder,
              paddingHorizontal: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              backgroundColor: theme.surface,
            }}
          >
            <Search size={14} color={theme.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={t("Search")}
              placeholderTextColor={theme.muted}
              style={{
                flex: 1,
                fontSize: 13.5,
                color: theme.text,
                paddingVertical: 0,
                ...noFocusRing,
              }}
            />
            {!!query && (
              <Pressable accessibilityLabel={t("Clear search")} onPress={() => setQuery("")}>
                <X size={13} color={theme.muted} />
              </Pressable>
            )}
          </View>

          <View style={{ gap: 4 }}>
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: "600",
                color: "#8B9398",
                paddingHorizontal: 10,
                marginBottom: 2,
              }}
            >
              {t("Files")}
            </Text>
            {fileItems.map((item) => (
              <NavItem key={item.id} id={item.id} label={item.label} icon={item.icon} />
            ))}
          </View>

          <View style={{ gap: 4 }}>
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: "600",
                color: "#8B9398",
                paddingHorizontal: 10,
                marginBottom: 2,
              }}
            >
              {t("Media")}
            </Text>
            {mediaItems.map((item) => (
              <NavItem key={item.id} id={item.id} label={item.label} icon={item.icon} />
            ))}
          </View>
        </View>

        <NavItem id="system" label="System files" icon={Folder} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: 38,
          paddingTop: 28,
          paddingBottom: 36,
          gap: 24,
        }}
      >
        <View style={[s.between, { alignItems: "center" }]}>
          <Text
            style={{
              fontSize: 28,
              fontWeight: "700",
              color: theme.text,
              letterSpacing: -0.6,
            }}
          >
            {t(categoryTitles[category])}
          </Text>
          {category === "images" && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setMediaNoticeOpen(true)}
              style={({ pressed }) => ({
                height: 36,
                borderRadius: 18,
                paddingHorizontal: 16,
                backgroundColor: pressed ? "#1559BA" : "#1A6AD8",
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
              })}
            >
              <Plus size={15} color="#FFFFFF" strokeWidth={2.2} />
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: "#FFFFFF" }}>
                {t("Create image")}
              </Text>
            </Pressable>
          )}
        </View>

        {category === "images" && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
            {imageFiles.map((file) => (
              <Pressable
                key={file.id}
                onPress={() => open({ type: "file", file })}
                style={({ pressed }) => ({
                  width: 190,
                  height: 190,
                  borderRadius: 18,
                  overflow: "hidden",
                  backgroundColor: "#EFEFEF",
                  borderWidth: 1,
                  borderColor: "#E8EAEB",
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Image
                  source={{ uri: api.url(file.url) }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              </Pressable>
            ))}
            {!imageFiles.length && (
              <Card
                style={{
                  backgroundColor: theme.subtle,
                  borderRadius: 20,
                  padding: 28,
                  width: "100%",
                  maxWidth: 460,
                  gap: 8,
                  borderWidth: 1,
                  borderColor: theme.line,
                }}
              >
                <ImageIcon size={24} color={theme.muted} />
                <Text style={{ fontSize: 15, fontWeight: "600", color: theme.text }}>
                  {q ? t("No matching images.") : t("No images yet")}
                </Text>
                <Text style={[s.muted, { color: theme.muted }]}>
                  {t("Images saved from conversations or uploads will appear here.")}
                </Text>
              </Card>
            )}
          </View>
        )}

        {category === "videos" && (
          <Card
            style={{
              backgroundColor: theme.subtle,
              borderRadius: 20,
              padding: 28,
              maxWidth: 460,
              gap: 8,
              borderWidth: 1,
              borderColor: theme.line,
            }}
          >
            <Clapperboard size={24} color={theme.muted} />
            <Text style={{ fontSize: 15, fontWeight: "600", color: theme.text }}>
              {t("Videos are coming later")}
            </Text>
            <Text style={[s.muted, { color: theme.muted }]}>
              {t("Video generation and playback are reserved here as a placeholder.")}
            </Text>
          </Card>
        )}

        {category === "podcasts" && (
          <Card
            style={{
              backgroundColor: theme.subtle,
              borderRadius: 20,
              padding: 28,
              maxWidth: 460,
              gap: 8,
              borderWidth: 1,
              borderColor: theme.line,
            }}
          >
            <AudioLines size={24} color={theme.muted} />
            <Text style={{ fontSize: 15, fontWeight: "600", color: theme.text }}>
              {t("Podcasts are coming later")}
            </Text>
            <Text style={[s.muted, { color: theme.muted }]}>
              {t("Audio digests and podcast notes are reserved here as a placeholder.")}
            </Text>
          </Card>
        )}

        {category === "spaces" && <SpacesScreen />}

        {category === "documents" && <FilesScreen />}

        {category === "system" && (
          <View style={{ gap: 22 }}>
            <BrowserScreen />
            <View style={{ gap: 10 }}>
              <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                {t("Workspace resources")}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                <Button small icon={BookOpen} onPress={() => navigate("console")}>
                  {t("Knowledge Wiki")}
                </Button>
                <Button small icon={Mail} onPress={() => navigate("mail")}>
                  {t("Mail")}
                </Button>
                <Button small icon={CalendarDays} onPress={() => navigate("calendar")}>
                  {t("Calendar")}
                </Button>
                <Button small icon={CalendarDays} onPress={() => navigate("interviews")}>
                  {t("Interviews")}
                </Button>
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      <Modal
        visible={mediaNoticeOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMediaNoticeOpen(false)}
      >
        <Pressable onPress={() => setMediaNoticeOpen(false)} style={s.modalShade}>
          <Pressable
            onPress={() => {}}
            style={[s.sheet, { maxWidth: 420, padding: 24, gap: 12, backgroundColor: "#FFFFFF" }]}
          >
            <Text style={{ fontSize: 17, fontWeight: "700", color: theme.text }}>
              {t("Create image")}
            </Text>
            <Text style={[s.muted, { color: theme.muted }]}>
              {t(
                "Image generation is not configured yet. Connect an image model later to enable it.",
              )}
            </Text>
            <Button
              small
              primary
              onPress={() => setMediaNoticeOpen(false)}
              style={{ alignSelf: "flex-end", marginTop: 4 }}
            >
              {t("Got it")}
            </Button>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
