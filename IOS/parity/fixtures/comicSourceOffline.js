// A comment containing `class OtherSource extends ComicSource` is ignored.
class ParitySource extends ComicSource {
  name = '对拍漫画书源';
  key = 'ciallo-parity-fixture';
  version = '1.0.0';
  search = {
    load: async (keyword) => {
      if (keyword === 'transport') {
        const response = await Network.get('https://example.com');
        if (response.status !== 200) throw new Error('Public HTTPS fixture returned ' + response.status);
      }
      return { comics: [{ id: 'fixture', title: keyword, cover: 'https://example.com/cover.jpg' }] };
    },
  };
}
